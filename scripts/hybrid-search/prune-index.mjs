#!/usr/bin/env node
/**
 * Build a smaller copy of the search index by pruning the topic association
 * table. The table is 52 % of the database; most of its 4.9 M rows are long
 * tails that never reach the first result page.
 *
 * This never overwrites the packaged database. It writes a separate file and
 * prints the size and row counts so the pruned copy can be evaluated with
 * `node scripts/evaluate-search-quality.mjs --database <copy> --gate`.
 */
import { copyFileSync, statSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, all) => {
  if (value.startsWith("--")) pairs.push([value.slice(2), all[index + 1] && !all[index + 1].startsWith("--") ? all[index + 1] : true]);
  return pairs;
}, []));
const source = path.resolve(args.database ?? "assets/bible/search/koino-search-v1.db");
const output = path.resolve(args.output ?? "scripts/hybrid-search/.cache/koino-search-pruned.db");
const maxPerDocument = Math.max(1, Number(args["max-topics-per-document"] ?? 40));
const maxPerTopic = Math.max(1, Number(args["max-documents-per-topic"] ?? 300));

if (source === output) throw new Error("Refusing to overwrite the source database. Pass --output.");
const before = statSync(source).size;
copyFileSync(source, output);
console.log(`copied ${source} -> ${output} (${(before / 1024 / 1024).toFixed(1)} MB)`);

const database = new DatabaseSync(output);
try {
  database.exec("PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA temp_store=MEMORY;");
  const count = () => database.prepare("SELECT COUNT(*) AS n FROM topic_documents").get().n;
  const beforeRows = count();

  database.prepare(`
    DELETE FROM topic_documents
     WHERE (topic_id, document_id) IN (
       SELECT topic_id, document_id FROM (
         SELECT topic_id, document_id,
                ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY weight DESC, topic_id) AS rn
           FROM topic_documents
       ) WHERE rn > ?
     )
  `).run(maxPerDocument);
  console.log(`kept at most ${maxPerDocument} topics per document: ${beforeRows} -> ${count()} rows`);

  database.prepare(`
    DELETE FROM topic_documents
     WHERE (topic_id, document_id) IN (
       SELECT topic_id, document_id FROM (
         SELECT topic_id, document_id,
                ROW_NUMBER() OVER (PARTITION BY topic_id ORDER BY weight DESC, document_id) AS rn
           FROM topic_documents
       ) WHERE rn > ?
     )
  `).run(maxPerTopic);
  console.log(`kept at most ${maxPerTopic} documents per topic: ${beforeRows} -> ${count()} rows`);

  database.exec("VACUUM; PRAGMA optimize;");
  const after = statSync(output).size;
  console.log(JSON.stringify({
    source, output, beforeBytes: before, afterBytes: after,
    savedBytes: before - after, savedPercent: +(((before - after) / before) * 100).toFixed(1),
    beforeRows, afterRows: count(), maxPerDocument, maxPerTopic,
  }, null, 2));
} finally {
  database.close();
}
