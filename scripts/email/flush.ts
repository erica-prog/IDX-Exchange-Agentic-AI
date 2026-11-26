// The 30-day purge of the email outbox (ADR-0009, D40-A). It sends nothing: a failed or unconfirmed email is
// never retried, because a retry could deliver something the user no longer expects.
// Usage: npm run email:flush

import { closePool } from "../../src/data/db.js";
import { purgeOutbox } from "../../src/email/workflow.js";

purgeOutbox()
  .then(({ purged }) => {
    console.log(`purged ${purged} outbox row(s) older than 30 days; nothing was sent`);
  })
  .catch((error) => {
    console.error("email purge failed:", (error as { code?: string }).code ?? (error as Error).name);
    process.exitCode = 1;
  })
  .finally(() => closePool());
