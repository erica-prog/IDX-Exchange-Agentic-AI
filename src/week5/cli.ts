import { parseArgs } from "node:util";

import { closePool } from "../week3/db.js";
import {
  getCityMarketSummary,
  listSoldCities,
  resolveCity,
  suggestCitiesFromMessage,
} from "./market-stats.js";
import { getPriceTrend } from "./price-trend.js";
import { formatCityNotFound, formatMarketSummary, type PriceTrend } from "./summary.js";

const FALLBACK_REPLY = "Sorry, I couldn't pull market stats right now. Please try again in a moment.";

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

const { values } = parseArgs({
  options: {
    city: { type: "string" },
    message: { type: "string" },
  },
});

const message = (values.city ?? values.message ?? (await readStdin())).trim();

if (!message) {
  console.error('Usage: idx-market-stats [--city "<city>"] [--message "<question>"] (or pipe the question on stdin)');
  process.exit(2);
}

try {
  const cities = await listSoldCities();
  const city = resolveCity(message, cities);

  if (!city) {
    console.log(formatCityNotFound(suggestCitiesFromMessage(message, cities)));
  } else {
    const [stats, trend] = await Promise.all([
      getCityMarketSummary(city),
      getPriceTrend(city).catch((error: unknown): PriceTrend | null => {
        console.error("idx-market-stats: price trend unavailable:", error);
        return null;
      }),
    ]);
    console.log(formatMarketSummary(stats, trend));
  }
} catch (error) {
  console.error("idx-market-stats error:", error);
  console.log(FALLBACK_REPLY);
  process.exitCode = 1;
} finally {
  await closePool();
}
