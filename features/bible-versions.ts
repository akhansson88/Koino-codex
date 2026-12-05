export const bibleVersions = [
  { id: "kjv", label: "KJV", translation: "KJV", databaseId: 1, searchIndexId: 1, hasSearchIndex: true, hasAudio: false },
  { id: "reformationsbibeln2026", label: "Reformationsbibeln 2026", translation: "Reformationsbibeln 2026", databaseId: 2, searchIndexId: 2, hasSearchIndex: true, hasAudio: true },
  // SFB15 and NKJV share the verse structure of SRB26 and KJV. Their semantic
  // search uses the aligned index as a proxy, while the reader always shows
  // their own text; this is far better than word-only search and avoids a
  // second 100 MB embedding index on every phone.
  { id: "sfb15", label: "Svenska Folkbibeln 2015", translation: "SFB15", databaseId: 3, searchIndexId: 2, hasSearchIndex: true, hasAudio: false },
  { id: "nkjv", label: "NKJV", translation: "NKJV", databaseId: 4, searchIndexId: 1, hasSearchIndex: true, hasAudio: false },
  { id: "bibiliyayera", label: "Bibiliya Yera", translation: "Bibiliya Yera", databaseId: 5, searchIndexId: null, hasSearchIndex: false, hasAudio: false },
  // Louis Segond shares KJV's exact verse numbering, so the KJV hybrid index
  // is a direct proxy while the reader shows the French text.
  { id: "louis-segond", label: "Louis Segond", translation: "Louis Segond", databaseId: 6, searchIndexId: 1, hasSearchIndex: true, hasAudio: false },
] as const;

export type BibleVersionId = (typeof bibleVersions)[number]["id"];

const defaultBibleVersionId: BibleVersionId = "kjv";

export function isBibleVersionId(value: unknown): value is BibleVersionId {
  return typeof value === "string" && bibleVersions.some((version) => version.id === value);
}

export function bibleVersionFor(versionId?: BibleVersionId) {
  return bibleVersions.find((version) => version.id === versionId) ?? bibleVersions.find((version) => version.id === defaultBibleVersionId) ?? bibleVersions[0];
}
