import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, test } from "node:test";

import {
  clearSession,
  FileSessionStore,
  freshSession,
  getSession,
  MemorySessionStore,
  pushTurn,
  rememberShown,
  SESSION_TTL_MS,
  SESSION_VERSION,
  updateDiscourse,
  updateSession,
  useSessionStore,
} from "../../src/memory/session.js";

beforeEach(() => useSessionStore(new MemorySessionStore()));

describe("session memory", () => {
  test("IDX-MEM-001 getSession creates an empty version-2 session once per user", () => {
    const session = getSession("a");
    assert.equal(session.conversationStep, 0);
    assert.equal(session.version, SESSION_VERSION);
    assert.deepEqual({ ...session.discourse, startedAt: undefined }, { shownIds: [], history: [], turns: [], prior: [], startedAt: undefined });
    updateSession("a", { city: "Irvine" });
    assert.equal(getSession("a").city, "Irvine");
  });

  test("IDX-MEM-002 users never see each other's answers", () => {
    updateSession("alice", { city: "Irvine", maxPrice: 1_200_000 });
    updateSession("bob", { city: "Pasadena" });
    assert.equal(getSession("alice").city, "Irvine");
    assert.equal(getSession("bob").city, "Pasadena");
    assert.equal(getSession("bob").maxPrice, undefined);
  });

  test("IDX-MEM-003 clearSession forgets everything", () => {
    updateSession("a", { city: "Irvine" });
    clearSession("a");
    assert.equal(getSession("a").city, undefined);
  });

  test("IDX-MEM-004 idle sessions expire", () => {
    const start = 1_000_000;
    updateSession("a", { city: "Irvine" }, start);
    assert.equal(getSession("a", start + SESSION_TTL_MS - 1).city, "Irvine");
    assert.equal(getSession("a", start + SESSION_TTL_MS + 1).city, undefined);
  });

  test("IDX-MEM-005 FileSessionStore persists across instances without storing phone numbers in file names", () => {
    const dir = mkdtempSync(join(tmpdir(), "idx-sessions-"));
    try {
      useSessionStore(new FileSessionStore(dir));
      updateSession("whatsapp:+15551234567", { city: "Irvine" });
      useSessionStore(new FileSessionStore(dir));
      assert.equal(getSession("whatsapp:+15551234567").city, "Irvine");
      assert.ok(readdirSync(dir).every((name) => !name.includes("5551234567")));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("IDX-MEM-006 a version-1 session file loads as a fresh session", () => {
    const dir = mkdtempSync(join(tmpdir(), "idx-sessions-"));
    try {
      const userId = "whatsapp:+15550001111";
      const hash = createHash("sha256").update(userId).digest("hex");
      writeFileSync(join(dir, `${hash}.json`), JSON.stringify({ city: "Irvine", maxPrice: 1_200_000, conversationStep: 2, updatedAt: Date.now() }));
      useSessionStore(new FileSessionStore(dir));
      const session = getSession(userId);
      assert.equal(session.version, SESSION_VERSION);
      assert.equal(session.city, undefined);
      assert.deepEqual(session.discourse.shownIds, []);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("IDX-MEM-008 an expired conversation is carried forward as a remembered summary, newest first, at most three", () => {
    const start = 1_000_000;
    updateSession("a", { city: "Glendale", maxPrice: 900_000, conversationStep: 3, discourse: { ...freshSession(start).discourse, focus: { kind: "listings", mode: "search", query: "condos in Glendale under 900k", city: "Glendale", itemIds: ["1", "2"], page: 1 }, shownIds: ["1", "2"], turns: [{ user: "condos in Glendale under 900k", summary: "showed 2 listings" }] } }, start);
    const next = getSession("a", start + SESSION_TTL_MS + 1);
    assert.equal(next.city, undefined);
    assert.equal(next.discourse.prior.length, 1);
    assert.equal(next.discourse.prior[0]?.city, "Glendale");
    assert.deepEqual(next.discourse.prior[0]?.filters, { city: "Glendale", maxPrice: 900_000 });
    assert.equal(next.discourse.prior[0]?.shownCount, 2);
    assert.equal(next.discourse.prior[0]?.turns[0]?.summary, "showed 2 listings");
    // a second expiry stacks, newest first, capped at three
    let t = start + SESSION_TTL_MS + 1;
    for (const city of ["Irvine", "Pasadena", "Orange"]) {
      updateSession("a", { city, conversationStep: 1, discourse: { ...getSession("a", t).discourse, turns: [{ user: city, summary: "asked" }] } }, t);
      t += SESSION_TTL_MS + 1;
      getSession("a", t);
    }
    const stacked = getSession("a", t);
    assert.deepEqual(stacked.discourse.prior.map((p) => p.city), ["Orange", "Pasadena", "Irvine"]);
  });

  test("IDX-MEM-007 discourse helpers dedupe shown IDs and strip phone numbers from turn summaries", () => {
    const session = freshSession();
    const shown = rememberShown({ ...session.discourse, shownIds: ["1", "2"] }, ["2", "3"]);
    assert.deepEqual(shown, ["1", "2", "3"]);
    const turns = pushTurn(session.discourse, "call me at +1 555 123 4567 about Irvine", "asked for a city");
    assert.match(turns[0]!.user, /\[number\]/);
    assert.ok(!turns[0]!.user.includes("4567"));
    updateDiscourse("u", { lastIntent: "market" });
    assert.equal(getSession("u").discourse.lastIntent, "market");
  });
});
