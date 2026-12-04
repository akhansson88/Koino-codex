# Search quality: tri-state validity, Swedish topics, proxy translations and reranking

This branch implements the code-level parts of the KOINO semantic-search plan.
It does not rebuild the 282 MB search index or run a model bake-off; those are
staged behind the quality gate below.

## What changed

1. **Tri-state query validity.** `classifyBibleQuery` now returns
   `accept`, `uncertain` or `reject`. A single ambiguous everyday noun
   (`iron`, `oil`, `plant`, `garden`, `wall`, `sheet`, `wedding`) no longer
   blocks a Bible story; only two independent off-domain signals, or a full
   off-domain phrase, reject the query. Uncertain queries still run and the
   result screen labels them as related passages. `valid` remains true only for
   a confident Bible query, so the existing 151-query validity suite still
   passes unchanged.
2. **Translation follows the interface language on a fresh install.** Swedish
   starts in Reformationsbibeln 2026; English starts in KJV. An existing
   explicit choice is kept.
3. **Reviewed Swedish topic vocabulary.** `swedish-topics.ts` maps 150 common
   Swedish pastoral, narrative and doctrinal terms to the canonical English
   topic labels. It feeds both exact topic matching and Swedish suggestions.
4. **Semantic search in SFB15 and NKJV.** Both translations now use the aligned
   KJV/SRB26 vector index as a proxy (`searchIndexId`). The reader always shows
   the selected translation's own text; only retrieval uses the proxy. Bibiliya
   Yera keeps the word-only fallback.
5. **Diacritic-insensitive fallback without a corpus scan.** A single long
   Swedish word typed without å/ä/ö ("forlatelse") is retried against the
   reader's own FTS index, which already uses `remove_diacritics 2`. The earlier
   full-corpus `LIKE` scan was removed after device measurements showed it cost
   over a second.
6. **Monolingual reranker.** After RRF, a small second pass rewards query-term
   coverage, section-heading coverage, channel agreement, exact topics and
   verse granularity, and softly discourages a third verse from the same
   chapter. It runs only when the query language and the selected text match;
   cross-lingual results keep the first-stage order.
7. **UX:** uncertain-query banner, empty-state recovery actions ("exact words",
   "suggested topics", "browse"), section headings on result cards, and local
   recent searches (8 per account/guest).
8. **A full-pipeline quality gate.** `scripts/evaluate-search-quality.mjs`
   runs the real app search over the 40-pair development set and the locked
   30-story narrative benchmark, in both languages and translations, and
   reports recall, MRR, empty-result rate and off-domain false positives.

## Measured result

Full app pipeline, locked 30-story narrative benchmark, 30 queries per cell:

| Cell | Before R@10 / MRR / empty | After R@10 / MRR / empty |
|---|---:|---:|
| English → KJV | 43.3 % / 0.225 / 12 | **63.3 % / 0.377 / 4** |
| Swedish → SRB26 | 56.7 % / 0.285 / 6 | **63.3 % / 0.448 / 2** |
| Swedish → KJV | 56.7 % / 0.284 / 6 | **66.7 % / 0.362 / 2** |
| English → SRB26 | 43.3 % / 0.247 / 12 | **63.3 % / 0.377 / 4** |

Development set, full app pipeline, 40 queries per cell:

| Cell | Before R@10 / MRR | After R@10 / MRR |
|---|---:|---:|
| KJV English | 70.0 % / 0.523 | **82.5 % / 0.607** |
| KJV Swedish | 65.0 % / 0.467 | **72.5 % / 0.496** |
| SRB26 English | 70.0 % / 0.521 | **77.5 % / 0.587** |
| SRB26 Swedish | 65.0 % / 0.468 | **75.0 % / 0.517** |

All 154 existing hybrid scenarios pass (`npm run validate:hybrid-search`), the
151-query validity suite passes, and the ten off-domain queries in the quality
gate return zero results.

## How to run

```powershell
# The vector extension is a build-only dependency.
$env:SQLITE_VEC_PATH = "C:\path\to\sqlite_vec\vec0.dll"
npm run validate:hybrid-search
npm run validate:search-quality
node --test scripts/search-engine.test.mjs scripts/search-lexical-fallback.test.mjs `
  scripts/search-query-validity.test.mjs scripts/search-suggestions.test.mjs `
  scripts/search-validity-regression.test.mjs
```

`validate:search-quality` fails if any cell drops below 72 % dev R@10, below
60 % narrative R@10, or above 15 % narrative empty results, or if an off-domain
query returns a result. Raise these thresholds as the index and model improve;
do not lower them to make a regression pass.

## Device acceptance (4 December 2026)

Pixel 11 Pro, Android 17, KOINO Dev served from this branch over Metro:

- Native search check: **PASS 28/28**.
- Cold first search: 6 704 ms; warm p95: **1 052 ms**; lexical p95: 184 ms.
- Swedish reference check: `Psaltaren 3:9` resolves to Psalm 3:9.
- New cases on the device: "The Wedding at Cana" → John 2:1–11;
  "En änka ger allt hon äger" → Mark 12:42–44; "forlatelse" → Psalms 32 /
  Matthew 12; "hopplöshet" → Romans 8:24–25; "Guds frid som övergår allt
  förstånd" → Philippians 4:6–9; "pengar kan inte tillfredsställa hjärtat" →
  1 Timothy 6:6–10.

Warm p95 is above the 600 ms phone target. The reader-FTS fallback cut the
slowest query (`forlatelse`) from 1 320 ms to 764 ms and lexical p95 to 184 ms;
the remaining cost is semantic inference and the ONNX model. Optimising the
device model remains a Phase 3 task.

## Index pruning experiment

`scripts/hybrid-search/prune-index.mjs` builds a separate copy with a capped
`topic_documents` table, and `publish-index.mjs` can promote it with refreshed
manifest hashes. The table is 52 % of the database, so the size prize is large:

| Limits (topics/doc, docs/topic) | Size | Saved | Rows | Quality result |
|---|---:|---:|---:|---|
| 40 / 300 | 151.5 MB | 46.4 % | 548 k | dev R@10 −2.5 pts |
| 60 / 500 | 161.7 MB | 42.8 % | 890 k | quality gate passes, but `hopplöshet` fails the hybrid suite |
| 60 / 1 000 | 172.5 MB | 38.9 % | 1.25 M | `hopplöshet` still fails |
| 200 / 1 000 | 195.3 MB | 30.9 % | 2.0 M | `Jesus owning the angels` fails |

Every tested prune regressed at least one existing topic-sensitive scenario.
The full 282 MB index therefore stays in place until a topic-aware prune (or a
separate low-end "lite" asset) is designed and passes the full hybrid suite.
The scripts are kept so the next attempt is reproducible; they never overwrite
the packaged database without `--apply`.

## Still staged

- Rebuild the index with contextual verse documents and prune the 147 MB topic
  table (`topic_documents` is 52 % of the database).
- Run the model bake-off (EmbeddingGemma-2, Qwen3-Embedding-0.6B,
  harrier-oss-v1-0.6B, multilingual-e5-base) against this same gate.
- Translate and review the remaining Swedish topic labels beyond the curated
  core, and add a Swedish study glossary.
- Add sentence-level cross-lingual query expansion; the current expansion only
  helps multi-word Swedish phrases with known concepts.
- Bring device warm p95 from 1 052 ms down to the 600 ms target (ONNX session,
  quantization, or a smaller model).
- Add polarity handling and intent-specific fusion weights.
- Add opt-in search feedback and a 500–1 000 query graded benchmark.
