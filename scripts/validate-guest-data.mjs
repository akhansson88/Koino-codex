import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";

import { build } from "esbuild";

const projectRoot = path.resolve(import.meta.dirname, "..");
const temporary = await mkdtemp(path.join(projectRoot, "node_modules", "koino-guest-data-"));
const outfile = path.join(temporary, "guest-data.cjs");

try {
  await build({
    entryPoints: [path.join(projectRoot, "state", "guest-data.ts")],
    bundle: true,
    format: "cjs",
    platform: "node",
    packages: "external",
    outfile,
    plugins: [{
      name: "guest-storage-boundary",
      setup(builder) {
        builder.onResolve({ filter: /^@\/state\/encryption\/local-storage$/ }, () => ({ path: "storage", namespace: "guest-fixture" }));
        builder.onLoad({ filter: /.*/, namespace: "guest-fixture" }, () => ({
          loader: "js",
          contents: "const m = new Map(); export default { getItem: async (k) => m.get(k) ?? null, setItem: async (k, v) => { m.set(k, v); }, removeItem: async (k) => { m.delete(k); } };",
        }));
      },
    }],
  });

  const require = createRequire(import.meta.url);
  const { GUEST_USER_ID, applyGuestAction, emptyGuestData } = require(outfile);
  let data = emptyGuestData();

  const verse = {
    book: "Psalms",
    chapter: 23,
    startVerse: 1,
    endVerse: 1,
    reference: "Psalm 23:1",
    text: "The Lord is my shepherd.",
    translation: "KJV",
  };

  data = applyGuestAction({ type: "saveVerse", verse }, data);
  assert.equal(data.savedVerses.length, 1, "a guest can save a verse");
  assert.equal(data.savedVerses[0].userId, undefined);

  data = applyGuestAction({ type: "createBookmarkCollection", name: "Comfort", color: "gold" }, data);
  const collection = data.bookmarkCollections[0];
  assert.ok(collection, "a guest can create a collection");
  data = applyGuestAction({ type: "updateSavedVerse", id: data.savedVerses[0].id, patch: { note: "Read this often", collectionId: collection.id } }, data);
  assert.equal(data.savedVerses[0].note, "Read this often");
  assert.equal(data.savedVerses[0].collectionId, collection.id);

  data = applyGuestAction({ type: "highlightVerses", color: "#FFC166", verses: [verse] }, data);
  assert.equal(data.bibleHighlights.length, 1, "a guest can highlight a verse");
  data = applyGuestAction({ type: "saveBibleHighlightColor", hex: "#112233", label: "Night" }, data);
  assert.ok(data.bibleHighlightColors.some((color) => color.hex === "#112233"));

  const range = {
    id: "day-1",
    displayReference: "Psalm 23:1-6",
    start: { book: "Psalms", chapter: 23, verse: 1 },
    end: { book: "Psalms", chapter: 23, verse: 6 },
  };
  data = applyGuestAction({
    type: "createBiblePlan",
    title: "Psalm week",
    ranges: [range],
    dayCount: 1,
    startDate: "2026-12-04",
  }, data);
  const plan = data.biblePlans[0];
  assert.ok(plan, "a guest can create a reading plan");
  assert.equal(plan.userId, GUEST_USER_ID);
  data = applyGuestAction({ type: "markBiblePlanDay", planId: plan.id, dayNumber: 1, read: true }, data);
  assert.equal(data.biblePlans[0].status, "completed", "a guest can complete a plan day");

  data = applyGuestAction({
    type: "startFast",
    mode: "custom",
    schedule: { kind: "continuous" },
    startDate: "2026-12-04",
    durationDays: 1,
    timeZone: "Europe/Stockholm",
    alertEnabled: false,
  }, data);
  const fast = data.fasts[0];
  assert.ok(fast, "a guest can start a fast");
  assert.equal(fast.userId, GUEST_USER_ID);
  data = applyGuestAction({ type: "endFast", id: fast.id }, data);
  assert.equal(data.fasts[0].status, "ended", "a guest can end a fast");

  data = applyGuestAction({
    type: "createJournalEntry",
    body: "A private thought",
    entryKind: "post",
    journalType: "reflection",
  }, data);
  const entry = data.journalEntries[0];
  assert.ok(entry, "a guest can write a journal entry");
  assert.equal(entry.isPrivate, true);
  assert.equal(entry.userId, GUEST_USER_ID);
  data = applyGuestAction({ type: "updateJournalEntry", id: entry.id, body: "An edited thought" }, data);
  assert.equal(data.journalEntries[0].body, "An edited thought");
  data = applyGuestAction({ type: "deleteJournalEntry", id: entry.id }, data);
  assert.equal(data.journalEntries.length, 0, "a guest can delete a journal entry");

  assert.equal(
    applyGuestAction({ type: "setNotificationPreference", key: "pushEnabled", value: false }, data),
    undefined,
    "account-only actions are left to the signed-in store",
  );

  console.log("Guest data checks passed: journal, bookmarks, highlights, reading plans and fasting stay private on the device.");
} finally {
  await rm(temporary, { recursive: true, force: true });
}
