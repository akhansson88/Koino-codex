#!/usr/bin/env node
/**
 * Publish a pruned search database as the packaged asset and refresh the
 * manifest hashes. Use only after `evaluate-search-quality.mjs --database`
 * passes on the pruned copy.
 *
 *   node scripts/hybrid-search/publish-index.mjs \
 *     --database scripts/hybrid-search/.cache/koino-search-pruned-60-500.db --apply
 */
import { copyFileSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, all) => {
  if (value.startsWith("--")) pairs.push([value.slice(2), all[index + 1] && !all[index + 1].startsWith("--") ? all[index + 1] : true]);
  return pairs;
}, []));
const root = path.resolve(import.meta.dirname, "../..");
const source = path.resolve(args.database ?? "");
const target = path.join(root, "assets/bible/search/koino-search-v1.db");
const manifestPath = path.join(root, "assets/bible/search/search-manifest.json");
if (!args.database || !args.apply) throw new Error("Pass --database <pruned.db> --apply after the quality gate passes.");

const hash = (algorithm) => {
  const digest = createHash(algorithm);
  digest.update(readFileSync(source));
  return digest.digest("hex");
};
const bytes = statSync(source).size;
const sha256 = hash("sha256");
const md5 = hash("md5");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
copyFileSync(source, target);
manifest.databaseSha256 = sha256;
manifest.assets.database = { ...manifest.assets.database, bytes, sha256, md5 };
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(JSON.stringify({ source, target, bytes, sha256, md5, manifest: manifestPath }, null, 2));
