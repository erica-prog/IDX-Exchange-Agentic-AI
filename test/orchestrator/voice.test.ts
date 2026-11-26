// Voice notes beside the written reply (plan D31-A, D33): the user is asked once, chooses in plain words,
// and the choice is kept; a voice note is answered aloud; nothing spoken differs from what is written.
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";

import type { KnowledgeFn } from "../../src/agents/knowledge/python-bridge.js";
import { AUDIO_OFFER } from "../../src/channels/whatsapp/voice.js";
import type { MarketStats } from "../../src/data/sold.js";
import { extractNumbers } from "../../src/llm/grounding.js";
import { MemorySessionStore, SESSION_TTL_MS, useSessionStore } from "../../src/memory/session.js";
import { orchestrate, type OrchestratorDeps } from "../../src/orchestrator/orchestrate.js";
import { SPOKEN_HELP, SPOKEN_OFFER } from "../../src/presentation/spoken.js";
import { KNOWN_CITIES, sessionWith } from "./router.test.js";
import { classifyByRules } from "../../src/orchestrator/router.js";

function stats(city: string): MarketStats {
  return {
    city, group: null, soldCount: 441, avgClosePrice: 1_659_955, avgPricePerSqft: 831, avgDaysOnMarket: 34, listToClosePct: 103.2, overAskingPct: 61,
    firstCloseDate: "2026-03-31", lastCloseDate: "2026-08-12", monthsCovered: 5, activeListings: 0,
    quantiles: { min: 300_000, p25: 900_000, p50: 1_298_000, p75: 2_000_000, max: 9_000_000 },
    window: { start: "2025-08-14", end: "2026-08-14", months: 12 },
  };
}

function harness(extra: Partial<OrchestratorDeps> = {}): OrchestratorDeps & { clock: { now: number } } {
  const clock = { now: 1_800_000_000_000 };
  const knowledge: KnowledgeFn = async () => ({ hits: [], abstain: true, reason: "under the floor", bestCosine: 0.1, sources: [], floors: {}, stale: [] });
  return {
    clock,
    now: () => clock.now,
    knowledge,
    knownCities: async () => KNOWN_CITIES,
    asOf: async () => "2026-04-28",
    coverage: async (city) => ({ city, inCity: 3, statewide: 100 }),
    market: { dataThrough: async () => "2026-08-14", stats: async (city) => stats(city), monthly: async () => [], trend: async () => null, ranking: async () => [], comps: async () => [], qualifiedComps: async () => [], knownCities: async () => KNOWN_CITIES },
    ...extra,
  };
}

const SNAPSHOT = "how's the market in Pasadena?";

describe("voice notes beside the written reply", () => {
  beforeEach(() => {
    useSessionStore(new MemorySessionStore());
    delete process.env.IDX_VOICE;
  });
  afterEach(() => {
    delete process.env.IDX_VOICE;
  });

  test("IDX-VOICE-010 the offer is made once, on the first reply, and a typed message stays text only until the user chooses", async () => {
    const h = harness();
    const first = await orchestrate("u", SNAPSHOT, h);
    assert.equal(first.audioOffer, AUDIO_OFFER);
    assert.equal(first.spoken, undefined);
    assert.ok(!first.reply.includes("voice note"), "the reply itself is unchanged; the offer travels beside it");
    assert.equal(first.session.prefs?.audioAsked, true);
    assert.equal(first.session.discourse.audioOffered, true);
    const second = await orchestrate("u", "Glendale", h);
    assert.equal(second.audioOffer, undefined);
    assert.equal(second.spoken, undefined);
    assert.equal(second.session.discourse.audioOffered, false);
  });

  test("IDX-VOICE-011 'audio on' speaks every reply from then on, 'audio off' stops it, and the state can be asked", async () => {
    const h = harness();
    await orchestrate("u", SNAPSHOT, h);
    const on = await orchestrate("u", "audio on", h);
    assert.equal(on.interpretation.intent, "audio");
    assert.match(on.reply, /^Audio is on\. I'll send a voice note with each answer\. Say "audio off" for text only\.$/);
    assert.match(on.spoken ?? "", /^Audio is on\./);
    assert.equal(on.session.prefs?.audio, "on");
    assert.equal(on.audioOffer, undefined);
    const spoken = await orchestrate("u", SNAPSHOT, h);
    assert.match(spoken.spoken ?? "", /^Pasadena market snapshot\. Based on 441 closed residential sales/);
    assert.match(spoken.spoken ?? "", /Homes sold for a median of \$1,298,000/);
    const writtenNumbers = new Set(extractNumbers(spoken.reply));
    assert.deepEqual(extractNumbers(spoken.spoken ?? "").filter((n) => !writtenNumbers.has(n)), [], "every spoken figure is a written one");
    assert.equal(spoken.session.discourse.focus?.kind, "market", "choosing audio did not disturb the conversation");
    const status = await orchestrate("u", "is audio on?", h);
    assert.match(status.reply, /^Audio is on: each answer comes with a voice note\./);
    const off = await orchestrate("u", "audio off", h);
    assert.match(off.reply, /^Audio is off\. You'll get text only\./);
    assert.equal(off.spoken, undefined, "the goodbye to audio is not itself spoken");
    const quiet = await orchestrate("u", SNAPSHOT, h);
    assert.equal(quiet.spoken, undefined);
    const help = await orchestrate("u", "audio on", h).then(() => orchestrate("u", "help", h));
    assert.equal(help.spoken, SPOKEN_HELP, "the menu of examples has its own short spoken form");
  });

  test("IDX-VOICE-012 a bare yes or no answers the offer only right after it and only when no real question is open", async () => {
    const yes = harness();
    await orchestrate("a", SNAPSHOT, yes);
    const accepted = await orchestrate("a", "yes please", yes);
    assert.equal(accepted.interpretation.audio, "on");
    assert.equal(accepted.session.prefs?.audio, "on");
    const no = harness();
    await orchestrate("b", SNAPSHOT, no);
    const declined = await orchestrate("b", "no thanks", no);
    assert.equal(declined.interpretation.audio, "off");
    assert.equal(declined.spoken, undefined);
    // "ok" is an acknowledgement, not a choice.
    const ok = harness();
    await orchestrate("c", SNAPSHOT, ok);
    const acknowledged = await orchestrate("c", "ok", ok);
    assert.equal(acknowledged.interpretation.intent, "smalltalk");
    assert.equal(acknowledged.session.prefs?.audio, undefined);
    // One turn later, "yes" no longer refers to the offer.
    const late = await orchestrate("c", "yes", ok);
    assert.notEqual(late.interpretation.intent, "audio");
    // A pending question keeps its answer: the offer never takes a reply meant for it.
    const pending = sessionWith({ pending: "budget", city: "Irvine" });
    pending.discourse.audioOffered = true;
    const answer = await classifyByRules("no", { session: pending, knownCities: KNOWN_CITIES });
    assert.notEqual(answer.intent, "audio");
  });

  test("IDX-VOICE-013 a voice note is answered aloud, with the offer spoken too; after 'audio off' a voice note gets text only", async () => {
    const h = harness({ voiceInput: true });
    const first = await orchestrate("u", SNAPSHOT, h);
    assert.match(first.spoken ?? "", /^Pasadena market snapshot\./);
    assert.ok(first.spoken?.endsWith(SPOKEN_OFFER), "someone who cannot read hears the question too");
    assert.equal(first.audioOffer, AUDIO_OFFER);
    const second = await orchestrate("u", SNAPSHOT, h);
    assert.ok(second.spoken && !second.spoken.includes(SPOKEN_OFFER), "the offer is spoken once");
    await orchestrate("u", "audio off", h);
    const quiet = await orchestrate("u", SNAPSHOT, h);
    assert.equal(quiet.spoken, undefined);
    assert.equal(quiet.trace.audio?.voiceIn, true);
    assert.equal(quiet.trace.audio?.spoken, false);
  });

  test("IDX-VOICE-014 'read that to me' speaks the last answer once without changing the choice", async () => {
    const h = harness();
    const nothing = await orchestrate("u", "read that to me", h);
    assert.equal(nothing.reply, "There's nothing to read out yet. Ask me something first.");
    assert.equal(nothing.spoken, undefined);
    const answer = await orchestrate("u", SNAPSHOT, h);
    assert.equal(answer.spoken, undefined);
    const read = await orchestrate("u", "read that to me", h);
    assert.equal(read.interpretation.audio, "once");
    assert.equal(read.reply, "Here is that answer as a voice note.");
    assert.match(read.spoken ?? "", /^Pasadena market snapshot\. Based on 441 closed residential sales/);
    assert.equal(read.session.prefs?.audio, undefined);
    const again = await orchestrate("u", "say that again", h);
    assert.equal(again.spoken, read.spoken, "the same answer, not the confirmation line");
    const next = await orchestrate("u", SNAPSHOT, h);
    assert.equal(next.spoken, undefined, "one answer was read; audio is still not on");
  });

  test("IDX-VOICE-015 the choice survives a reset and a conversation that expired", async () => {
    const h = harness();
    await orchestrate("u", SNAPSHOT, h);
    await orchestrate("u", "audio on", h);
    const reset = await orchestrate("u", "reset", h);
    assert.equal(reset.session.prefs?.audio, "on");
    assert.equal(reset.spoken, "Okay, starting fresh. Tell me a city, a budget, or describe the home you want.", "a listener hears that the reset happened");
    const after = await orchestrate("u", SNAPSHOT, h);
    assert.ok(after.spoken);
    assert.equal(after.audioOffer, undefined, "never asked again once chosen");
    h.clock.now += SESSION_TTL_MS + 60_000;
    const later = await orchestrate("u", SNAPSHOT, h);
    assert.equal(later.session.conversationStep, 1, "a new conversation");
    assert.ok(later.spoken, "with the same choice");
    assert.equal(later.session.prefs?.audio, "on");
  });

  test("IDX-VOICE-016 the turn record says whether a voice note was made, never what it said; IDX_VOICE=off disables all of it", async () => {
    const h = harness();
    await orchestrate("u", "audio on", h);
    const turn = await orchestrate("u", SNAPSHOT, h);
    assert.deepEqual(turn.trace.audio, { spoken: true, chars: turn.spoken?.length, voiceIn: false, pref: "on" });
    const record = JSON.stringify(turn.trace);
    assert.ok(!record.includes("Pasadena market snapshot") && !record.includes("1,298,000"), "no spoken or written text in the record");
    process.env.IDX_VOICE = "off";
    const disabled = await orchestrate("u", SNAPSHOT, harness({ voiceInput: true }));
    assert.equal(disabled.spoken, undefined);
    assert.equal(disabled.audioOffer, undefined);
    assert.equal(disabled.trace.audio, undefined);
    const fresh = await orchestrate("new", SNAPSHOT, harness());
    assert.equal(fresh.audioOffer, undefined);
  });

  test("IDX-VOICE-017 an error reply is never spoken and never carries the offer", async () => {
    const h = harness({ voiceInput: true });
    h.market = { ...h.market, stats: async () => { throw new Error("database down"); } };
    const original = console.error;
    console.error = () => {};
    try {
      const turn = await orchestrate("u", SNAPSHOT, h);
      assert.match(turn.reply, /^Sorry, I hit an issue/);
      assert.equal(turn.spoken, undefined);
      assert.equal(turn.audioOffer, undefined);
    } finally {
      console.error = original;
    }
  });
});
