#!/usr/bin/env node
// One-time backfill: gives every existing KOINO profile a unique @handle and
// builds the server-only search index. Safe to rerun; existing handles are kept.
import { createRequire } from "node:module";

const requireFromFunctions = createRequire(new URL("../functions/package.json", import.meta.url));
const { initializeApp, getApps } = requireFromFunctions("firebase-admin/app");
const { getDatabase } = requireFromFunctions("firebase-admin/database");
const { foldName, nicknameKey, searchTokensFor } = requireFromFunctions("./lib/social/normalize.js");

// Never default to production: an explicit project is required, and touching
// koino-codex also requires --prod so a typo cannot backfill the live database.
const projectId = process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT;
if (!projectId) {
  console.error("Set GOOGLE_CLOUD_PROJECT (koino-dev or koino-codex) before running this backfill.");
  process.exit(1);
}
if (projectId === "koino-codex" && !process.argv.includes("--prod")) {
  console.error("Refusing to write to production without --prod.");
  process.exit(1);
}
const app = getApps().length ? getApps()[0] : initializeApp({ projectId });
const db = getDatabase(app);
const dryRun = process.argv.includes("--dry-run");

function baseHandle(name) {
  const folded = foldName(name).replace(/[^a-z0-9 ]/g, "").trim();
  const words = folded.split(" ").filter(Boolean);
  const base = (words.length > 1 ? `${words[0]}.${words[words.length - 1]}` : words[0] || "koino").slice(0, 20);
  return base.length >= 3 ? base : `${base}koino`.slice(0, 20);
}

async function reserve(handle, uid) {
  const result = await db.ref(`nicknames/${handle}`).transaction((current) => {
    if (current === null || current === uid) return uid;
    return undefined;
  });
  return result.committed;
}

async function main() {
  const snapshot = await db.ref("encryptedData/profiles").get();
  const profiles = snapshot.val() ?? {};
  let assigned = 0;
  let skipped = 0;
  for (const [uid, profile] of Object.entries(profiles)) {
    if (!profile || typeof profile.name !== "string") continue;
    if (typeof profile.nickname === "string" && profile.nickname) {
      skipped += 1;
      continue;
    }
    const base = baseHandle(profile.name);
    let handle = base;
    let reserved = false;
    for (let attempt = 0; attempt < 50 && !reserved; attempt += 1) {
      if (attempt > 0) handle = `${base.slice(0, 15)}${attempt + 1}`.slice(0, 20);
      if (dryRun) {
        const taken = await db.ref(`nicknames/${handle}`).get();
        reserved = !taken.exists() || taken.val() === uid;
      } else {
        reserved = await reserve(handle, uid);
      }
    }
    if (!reserved) {
      console.warn(`No free handle for ${uid}; skipped.`);
      continue;
    }
    const tokens = searchTokensFor(profile.name, handle);
    const communities = (await db.ref(`encryptedData/userGroups/${uid}`).get()).val() ?? {};
    const index = {
      uid,
      name: profile.name,
      nameFold: foldName(profile.name),
      nickname: handle,
      image: profile.image ?? null,
      communityIds: Object.fromEntries(Object.keys(communities).map((groupId) => [groupId, true])),
      discoverable: {
        name: profile.discoverable?.name !== false,
        nickname: profile.discoverable?.nickname !== false,
        email: profile.discoverable?.email !== false,
      },
      tokens,
      updatedAt: new Date().toISOString(),
    };
    const updates = {
      [`encryptedData/profiles/${uid}/nickname`]: handle,
      [`nicknames/${nicknameKey(handle)}`]: uid,
      [`userSearchIndex/${uid}`]: index,
    };
    for (const token of tokens) updates[`searchTokens/${token}/${uid}`] = true;
    if (!dryRun) await db.ref().update(updates);
    assigned += 1;
    console.log(`${dryRun ? "[dry-run] " : ""}@${handle} -> ${profile.name} (${uid})`);
  }
  console.log(`Backfill complete: ${assigned} assigned, ${skipped} already had a handle.`);
}

main().then(() => process.exit(0)).catch((error) => {
  console.error(error);
  process.exit(1);
});
