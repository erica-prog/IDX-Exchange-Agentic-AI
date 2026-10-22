import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";

import { closePool, getPool } from "../../src/data/db.js";

describe("OpenClaw skill entry point over WhatsApp-style turns (needs MySQL)", () => {
  after(closePool);

  test("IDX-LIVE-001 separate processes share one conversation through the file store", async (t) => {
    try {
      await getPool().query("SELECT 1");
    } catch {
      return t.skip("MySQL unavailable");
    }

    const sessionDir = mkdtempSync(join(tmpdir(), "idx-cli-"));
    const run = (message: string) =>
      execFileSync("skills/idx-assistant/scripts/run.sh", ["--user", "whatsapp:+15550009999"], {
        input: message,
        encoding: "utf8",
        env: { ...process.env, IDX_SESSION_DIR: sessionDir, IDX_TURN_LOG: "off", IDX_LLM: "off" },
      });

    try {
      const first = run("Find homes in Los Angeles");
      assert.match(first, /What price range should I search in Los Angeles\?/);
      const second = run("Under $1.2M");
      assert.match(second, /homes in Los Angeles, under \$1,200,000 \(asking prices\)/);
      assert.match(second, /\*.+, Los Angeles\*/);
      assert.match(second, /Source: active MLS listings \(rets_property\), asking prices, feed updated/);
      const third = run("Single family with at least 3 beds");
      assert.match(third, /single family in Los Angeles, under \$1,200,000, 3\+ beds/);
      assert.match(third, /\d+ photos/);
      const confirm = run("how's the market there?");
      assert.match(confirm, /Do you mean Los Angeles, where we've been searching\?/);
      const market = run("yes");
      assert.match(market, /\*Los Angeles market snapshot\*/);
      assert.match(market, /sale prices, not asking prices/);
      const why = run("why?");
      assert.match(why, /Where that came from/);
    } finally {
      rmSync(sessionDir, { recursive: true, force: true });
    }
  });
});
