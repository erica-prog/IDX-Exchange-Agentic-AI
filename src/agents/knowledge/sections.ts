// Whole sections of the reference documents (plan chat-ux-refresh, D141-D142). A broad question ("what are the
// property types?") needs every passage of its section, and "tell me more" needs the passages not yet shown, so
// both read the section from the chunk files the knowledge index is built from (knowledge/chunks), in document
// order. The retriever ranks passages; this reads them, so no embedding call is made.

import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { KnowledgeHit } from "./python-bridge.js";

const CHUNK_DIR = fileURLToPath(new URL("../../../knowledge/chunks/", import.meta.url));
const FILES = ["primer.jsonl", "trestle.jsonl"];

let cache: KnowledgeHit[] | null = null;

function load(): KnowledgeHit[] {
  if (cache) return cache;
  const hits: KnowledgeHit[] = [];
  for (const file of FILES) {
    const path = `${CHUNK_DIR}${file}`;
    if (!existsSync(path)) continue;
    for (const line of readFileSync(path, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        const c = JSON.parse(line) as Record<string, unknown>;
        if (typeof c.chunk_id !== "string" || typeof c.text !== "string") continue;
        hits.push({
          chunkId: c.chunk_id,
          source: String(c.source ?? ""),
          title: String(c.title ?? ""),
          section: String(c.section ?? ""),
          term: String(c.term ?? ""),
          text: c.text,
          aliases: Array.isArray(c.aliases) ? c.aliases.filter((a): a is string => typeof a === "string") : [],
          meta: {},
          score: 1,
          lexical: 0,
        });
      } catch {
        // A malformed line is skipped; the rest of the file still answers.
      }
    }
  }
  cache = hits;
  return hits;
}

/** The section a primer passage belongs to: "primer:8" for "primer:8:row-cdom"; null for other sources. */
export function sectionOf(chunkId: string): string | null {
  const m = /^(primer:\d+):/.exec(chunkId);
  return m ? m[1]! : null;
}

/** Every passage of a section, in document order; empty when the chunk files are missing. */
export function sectionPassages(section: string): KnowledgeHit[] {
  return load().filter((h) => h.chunkId.startsWith(`${section}:`));
}

/** A field's row in the Trestle field list ("PropertyType"), if the file is present. */
export function fieldPassage(field: string): KnowledgeHit | undefined {
  return load().find((h) => h.source === "trestle" && h.term === field);
}

/** For tests: read the files again. */
export function resetSections(): void {
  cache = null;
}
