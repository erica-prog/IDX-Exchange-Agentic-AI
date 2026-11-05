# Knowledge sources for the RAG agent

What the knowledge agent (ADR-0008, `docs/plans/knowledge-rag-plan.md`) is
grounded in, and how the files here are produced.

| Path | What | Tracked |
| --- | --- | --- |
| `raw/` | the two source PDFs: the Real Estate Data Analyst Primer and the Trestle Property field list | no (third-party documents) |
| `text/` | `pdftotext -layout` output, the exported metric definitions, and the saved column lists; regenerated | no |
| `method.md` | hand-written rules for how the market numbers are computed; one `##` section is one chunk | yes |
| `summaries/` | one dated market summary per city from `npm run knowledge:summaries` | yes |
| `chunks/` | one JSONL file per source from `npm run knowledge:chunks`, plus `manifest.json` with the hash of every source file; review before indexing | yes |

`npm run index:knowledge` embeds the chunks into MySQL and
`data/embeddings/knowledge.npz`; it refuses stale sources and `--check`
says whether the index is current. `npm run eval:knowledge` scores
retrieval on `eval/knowledge/golden.jsonl`; `python -m idx.cli.rag_answer
--samples` runs the prescribed four-function pipeline over the reference
windows.

The training handbook is never a source: the chunk build fails if its page
footer appears in any chunk. Commands and the extraction steps are in
`docs/operations.md` ("Knowledge sources").
