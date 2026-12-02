import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { initializeApp } from "firebase/app";
import { connectAuthEmulator, createUserWithEmailAndPassword, getAuth } from "firebase/auth";
import { connectDatabaseEmulator, get, getDatabase, ref, set } from "firebase/database";

const projectId = "demo-koino";
const namespace = "demo-koino-default-rtdb";
process.env.FIREBASE_DATABASE_EMULATOR_HOST = "127.0.0.1:9001";
const requireFromFunctions = createRequire(new URL("../functions/package.json", import.meta.url));
const { initializeApp: initializeAdminApp } = requireFromFunctions("firebase-admin/app");
const { getAuth: getAdminAuth } = requireFromFunctions("firebase-admin/auth");
const { getDatabase: getAdminDatabase } = requireFromFunctions("firebase-admin/database");
const admin = initializeAdminApp({ projectId, databaseURL: `https://${namespace}.firebaseio.com` }, "social-rules-fixtures");

async function client(label, verified = true) {
  const app = initializeApp({
    apiKey: "fake-api-key",
    authDomain: `${projectId}.firebaseapp.com`,
    projectId,
    databaseURL: `https://${namespace}.firebaseio.com`,
  }, label);
  const auth = getAuth(app);
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  const database = getDatabase(app);
  connectDatabaseEmulator(database, "127.0.0.1", 9001);
  const credential = await createUserWithEmailAndPassword(auth, `${label}@example.test`, "test-password-123");
  if (verified) {
    await getAdminAuth(admin).updateUser(credential.user.uid, { emailVerified: true });
    await credential.user.reload();
    await credential.user.getIdToken(true);
  }
  return { database, uid: credential.user.uid };
}

async function denied(run) {
  try {
    await run();
  } catch (error) {
    assert.match(String(error?.message ?? error), /permission[ _]denied/i);
    return;
  }
  assert.fail("Expected the database rules to deny this operation.");
}

async function main() {
  const alice = await client("social-alice");
  const bob = await client("social-bob");
  const outsider = await client("social-outsider");
  const pending = await client("social-pending", false);
  const pair = [alice.uid, bob.uid].sort().join("__");
  const threadId = pair;

  await getAdminDatabase(admin).ref("/").set({
    encryptedData: {
      profiles: {
        [alice.uid]: { id: alice.uid, name: "Alice Andersson", nickname: "alice" },
        [bob.uid]: { id: bob.uid, name: "Bob Berg", nickname: "bob" },
      },
    },
    userSearchIndex: {
      [alice.uid]: { uid: alice.uid, name: "Alice Andersson", nameFold: "alice andersson", nickname: "alice" },
    },
    nicknames: { alice: alice.uid, bob: bob.uid },
    friendships: {
      [pair]: { id: pair, members: { [alice.uid]: true, [bob.uid]: true }, requesterId: alice.uid, addresseeId: bob.uid, status: "accepted" },
    },
    userFriends: {
      [alice.uid]: { [bob.uid]: { pairId: pair, status: "friend", name: "Bob Berg", nickname: "bob" } },
      [bob.uid]: { [alice.uid]: { pairId: pair, status: "friend", name: "Alice Andersson", nickname: "alice" } },
    },
    blocks: { [alice.uid]: { [outsider.uid]: { createdAt: new Date().toISOString() } } },
    dmThreads: {
      [threadId]: { id: threadId, members: { [alice.uid]: true, [bob.uid]: true }, createdAt: new Date().toISOString() },
    },
    dmMessages: {
      [threadId]: { message_1: { id: "message_1", senderId: alice.uid, kind: "text", text: "Hello Bob", createdAt: new Date().toISOString() } },
    },
    userDmThreads: {
      [alice.uid]: { [threadId]: { threadId, otherUid: bob.uid, otherName: "Bob Berg", preview: "Hello Bob" } },
    },
    signupGuard: {
      verificationQueue: {
        [pending.uid]: { fullName: "Pending Person", nickname: "pending", status: "pending", expiresAt: Date.now() + 60000 },
        [alice.uid]: { fullName: "Alice Andersson", nickname: "alice", status: "completed" },
      },
    },
  });

  // Participants can read their thread and messages.
  assert.equal((await get(ref(bob.database, `dmThreads/${threadId}`))).exists(), true);
  assert.equal((await get(ref(alice.database, `dmMessages/${threadId}`))).exists(), true);

  // Outsiders cannot read conversations, friends or personal indexes.
  await denied(() => get(ref(outsider.database, `dmThreads/${threadId}`)));
  await denied(() => get(ref(outsider.database, `dmMessages/${threadId}`)));
  await denied(() => get(ref(outsider.database, `friendships/${pair}`)));
  await denied(() => get(ref(outsider.database, `userFriends/${alice.uid}`)));
  await denied(() => get(ref(outsider.database, `userDmThreads/${alice.uid}`)));
  await denied(() => get(ref(outsider.database, `blocks/${alice.uid}`)));
  await denied(() => get(ref(outsider.database, `userSearchIndex/${alice.uid}`)));
  await denied(() => get(ref(outsider.database, `nicknames/alice`)));

  // No client may write a social node; every write is server-only.
  await denied(() => set(ref(alice.database, `dmMessages/${threadId}/message_2`), { id: "message_2", senderId: alice.uid, kind: "text", text: "forged" }));
  await denied(() => set(ref(alice.database, `dmThreads/${threadId}/lastMessage`), { text: "forged" }));
  await denied(() => set(ref(alice.database, `userFriends/${alice.uid}/${outsider.uid}`), { status: "friend" }));
  await denied(() => set(ref(alice.database, `friendships/${pair}/status`), "pending"));
  await denied(() => set(ref(alice.database, `blocks/${alice.uid}/${bob.uid}`), { createdAt: Date.now() }));
  await denied(() => set(ref(alice.database, `userSearchIndex/${alice.uid}/name`), "Changed"));
  await denied(() => set(ref(alice.database, `nicknames/mallory`), alice.uid));

  // Email verification is required for profile reads and writes.
  await denied(() => get(ref(pending.database, `encryptedData/profiles/${alice.uid}`)));
  await denied(() => set(ref(pending.database, `encryptedData/profiles/${pending.uid}`), { id: pending.uid, name: "Pending Person" }));

  // The pending shell may read only its own queue entry and not another's.
  assert.equal((await get(ref(pending.database, `signupGuard/verificationQueue/${pending.uid}`))).exists(), true);
  await denied(() => get(ref(pending.database, `signupGuard/verificationQueue/${alice.uid}`)));

  // A verified member can still write their own profile.
  await set(ref(alice.database, `encryptedData/profiles/${alice.uid}/theme`), "dark");

  console.log("Social rules passed.");
}

main().then(() => process.exit(0)).catch((error) => {
  console.error(error);
  process.exit(1);
});
