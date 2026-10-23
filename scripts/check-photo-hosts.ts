// Reachability probe for D9-A: are the photo URLs in rets_property.L_Photos
// publicly served? Sends HEAD requests to a sample and prints status per host.
// Usage: npx tsx scripts/check-photo-hosts.ts [sample size, default 10]

import type { RowDataPacket } from "mysql2/promise";

import { closePool, getPool } from "../src/data/db.js";
import { firstPhotoUrl } from "../src/data/listings.js";

async function main(): Promise<void> {
  const sample = Math.min(50, Math.max(1, Number(process.argv[2] ?? 10)));
  const [rows] = await getPool().query<RowDataPacket[]>(
    "SELECT L_Photos FROM rets_property WHERE L_Status = 'Active' AND L_Photos IS NOT NULL AND L_Photos <> '' ORDER BY id LIMIT ?",
    [sample],
  );
  const urls = rows.map((r) => firstPhotoUrl(r.L_Photos)).filter((u): u is string => Boolean(u));
  const byHost = new Map<string, { ok: number; failed: number }>();
  for (const url of urls) {
    const host = new URL(url).host;
    const tally = byHost.get(host) ?? { ok: 0, failed: 0 };
    try {
      const res = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(8000) });
      const image = res.ok && (res.headers.get("content-type") ?? "").startsWith("image/");
      image ? tally.ok++ : tally.failed++;
      console.log(`${res.status} ${res.headers.get("content-type") ?? "-"} ${host}`);
    } catch (error) {
      tally.failed++;
      console.log(`ERR ${host} ${(error as Error).message}`);
    }
    byHost.set(host, tally);
  }
  console.log("\nPer host (image responses / failures):");
  for (const [host, t] of byHost) console.log(`  ${host}: ${t.ok} ok, ${t.failed} failed`);
  const total = [...byHost.values()].reduce((a, t) => ({ ok: a.ok + t.ok, failed: a.failed + t.failed }), { ok: 0, failed: 0 });
  console.log(total.ok > 0 ? "\nHosts are public: show the first photo URL on the details card (links can expire)." : "\nNo public photos: fall back to 'photos available through the listing agent'.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => closePool());
