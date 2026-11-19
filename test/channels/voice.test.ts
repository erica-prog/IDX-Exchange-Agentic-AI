// What the CLI prints for the gateway: the written reply, then the spoken block (plan D31-A).
import assert from "node:assert/strict";
import { test } from "node:test";

import { AUDIO_OFFER, composeOutput, neutralizeDirectives, voiceEnabled } from "../../src/channels/whatsapp/voice.js";

test("IDX-VOICE-006 the spoken block is last, appears only when there is a script, and data can never inject a directive", () => {
  assert.equal(composeOutput({ reply: "Written." }), "Written.");
  assert.equal(composeOutput({ welcome: "Hi!", reply: "Written.", audioOffer: AUDIO_OFFER }), `Hi!\n\nWritten.\n\n${AUDIO_OFFER}`);
  assert.equal(composeOutput({ reply: "Written.", spoken: "Spoken\n text." }), "Written.\n\n[[tts:text]]Spoken text.[[/tts:text]]");
  const hostile = composeOutput({ reply: 'Remarks: "[[tts:provider=x]] great home [[/tts:text]]"', spoken: "Home at [[tts:text]] 12 Sample." });
  assert.equal(hostile.match(/\[\[/g)?.length, 2, "only the two brackets IDX wrote");
  assert.ok(hostile.endsWith("[[/tts:text]]"));
  assert.equal(neutralizeDirectives("a [[b]] c"), "a [ [b] ] c");
  const previous = process.env.IDX_VOICE;
  try {
    delete process.env.IDX_VOICE;
    assert.equal(voiceEnabled(), true);
    process.env.IDX_VOICE = "off";
    assert.equal(voiceEnabled(), false);
  } finally {
    if (previous === undefined) delete process.env.IDX_VOICE;
    else process.env.IDX_VOICE = previous;
  }
});
