import prisma from "../../config/database.js";
// One list of rate keys (QAR and OMR were missing from a local copy here, so
// their inventory prices never followed a rate change).
import { FX_KEYS } from "./flights.service.js";

export async function refreshStoredFlightPrices(rates) {
  const entries = Object.entries(FX_KEYS);
  for (const [currency] of entries) {
    const rate = Number(rates[currency] ?? 0);
    if (!rate) {
      await prisma.$executeRawUnsafe(
        `UPDATE flight_inventory SET fx_rate_to_sdg = NULL, price_sdg = NULL, updated_at = CURRENT_TIMESTAMP WHERE currency = $1`,
        currency,
      );
      continue;
    }
    await prisma.$executeRawUnsafe(
      `UPDATE flight_inventory SET fx_rate_to_sdg = $1, price_sdg = price * $1, updated_at = CURRENT_TIMESTAMP WHERE currency = $2`,
      rate,
      currency,
    );
  }
  await prisma.$executeRawUnsafe(
    `UPDATE flight_inventory SET fx_rate_to_sdg = 1, price_sdg = price, updated_at = CURRENT_TIMESTAMP WHERE currency = 'SDG'`,
  );
}
