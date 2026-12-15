import { sql } from "drizzle-orm";

import type { TDatabase } from "@/db";

// Every lock needs its own key, or unrelated changes would wait for each other. Large, so other software taking
// advisory locks on the same database does not pick them
export enum AdvisoryLock {
  PartComponent = 4_242_001,
  // Numbers and dates are checked against the other Albaranes, so two creations or date changes at the same time would
  // both pass against the same ones. Not a table lock: invoice.delete holds the Factura table while it writes Albaranes
  DeliveryNoteNumbering = 4_242_002,
  // A Máquina's queue and active Orden depend on the other Máquinas and on what is deleted, so no row lock covers them.
  // Taken before any row lock, or a deletion and a stop would wait for each other
  MachineQueue = 4_242_003,
}

// Held until the transaction ends
export async function takeAdvisoryLock(tx: TDatabase, lock: AdvisoryLock) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(${lock})`);
}
