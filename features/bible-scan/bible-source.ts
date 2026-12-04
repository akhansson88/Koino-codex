import { queryBibleChapterAsync, queryBibleScanVerses } from "@/features/bible-database";
import type { ScanBibleSource } from "./types";

/**
 * The runtime bridge between the page locator and the bundled Bible database.
 * Everything stays on the device and read-only.
 */
export const bibleScanSource: ScanBibleSource = {
  async searchVerses(tokens, limitPerTranslation) {
    return queryBibleScanVerses(tokens, limitPerTranslation);
  },
  async getChapter(translation, book, chapter) {
    const result = await queryBibleChapterAsync(translation, book, chapter);
    return result.verses.map((verse) => ({ verse: verse.verse, text: verse.text }));
  },
};
