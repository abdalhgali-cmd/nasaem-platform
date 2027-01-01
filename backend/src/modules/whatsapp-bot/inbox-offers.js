// Staff-only, read-only. Never pass a stored quote, slots or fare to the UI.
import { quoteFare } from "./fare-quote.js";

const khartoumDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "Africa/Khartoum" });

export async function flightFollowups(db, now, config, loadRates) {
  const day = khartoumDay.format(now);
  // Count every successful offer today, but only display the latest per chat.
  // A customer reply of any kind ends follow-up, even if processing failed.
  const results = await db.$queryRaw`
    WITH sent AS (
      SELECT id, "conversationId", "sentAt",
        ("sentAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Africa/Khartoum')::date = ${day}::date AS today
      FROM "WaMessage"
      WHERE "sentAt" BETWEEN ${new Date(now.getTime() - 7 * 86400000)} AND ${now}
        AND direction = 'OUTBOUND' AND author = 'BOT' AND intent = 'FLIGHT'
        AND status = 'SENT' AND error IS NULL
        AND (meta->>'deliveryStatus') IS DISTINCT FROM 'failed'
        AND (meta->>'simulated') IS DISTINCT FROM 'true'
        AND meta->'quote'->'sale'->>'totalSdg' IS NOT NULL
    ), latest AS (
      SELECT DISTINCT ON ("conversationId") * FROM sent
      ORDER BY "conversationId", "sentAt" DESC, id DESC
    ), waiting AS (
      SELECT l.*, count(*) OVER ()::int AS pending,
        (count(*) FILTER (WHERE today) OVER ())::int AS "pendingToday"
      FROM latest l
      WHERE NOT EXISTS (
        SELECT 1 FROM "WaMessage" r WHERE r."conversationId" = l."conversationId"
          AND r."createdAt" >= l."sentAt" AND r.direction = 'INBOUND' AND r.author = 'CUSTOMER'
      )
      ORDER BY l."sentAt" DESC, l.id DESC LIMIT 100
    )
    SELECT totals.*, w.pending, w."pendingToday", w."sentAt", c.id, c."displayName", c."waId",
      c."assignedUserId", m.meta->'quote' AS quote
    FROM (SELECT count(*)::int AS "sentToday" FROM sent WHERE today) totals
    LEFT JOIN waiting w ON true
    LEFT JOIN "WaConversation" c ON c.id = w."conversationId"
    LEFT JOIN "WaMessage" m ON m.id = w.id
    ORDER BY w."sentAt" DESC, w.id DESC`;
  const { sentToday, pendingToday, pending } = results[0];
  const offers = results.filter(r => r.id);
  // SupplierFare is upserted by an immutable key including flight, day,
  // cabin, account and passenger type. Never substitute a cheap route minimum.
  const ids = [...new Set(offers.map(r => r.quote.internal?.fareId).filter(id => typeof id === "string"))];
  const [fares, rates, rules] = ids.length ? await Promise.all([
    db.supplierFare.findMany({ where: { id: { in: ids } }, select: {
      id: true, origin: true, destination: true, departDate: true, flightNumber: true,
      airlineCode: true, passengerType: true, available: true, seatsAvailable: true,
      reviewStatus: true, observedAt: true, totalAmount: true, netAmount: true, currency: true,
    } }),
    loadRates(), db.botMarginRule.findMany({ where: { active: true } }),
  ]) : [[], {}, []];
  const byId = new Map(fares.map(f => [f.id, f]));
  const rows = offers.map(r => {
    const { id, displayName, waId, sentAt, assignedUserId, quote } = r;
    const sale = quote.sale;
    const departure = String(sale.departDate).slice(0, 10);
    const fare = byId.get(quote.internal?.fareId);
    const totalSdg = offerTotal(quote);
    const drop = departure >= day && totalSdg !== null
      ? lowerSale(quote, fare, sentAt, now, config, rates, rules) : null;
    return { id, displayName, waId, sentAt, assignedUserId, origin: sale.origin,
      destination: sale.destination, departure, totalSdg, drop };
  });
  return { day, sentToday, pendingToday: pendingToday ?? 0, pending: pending ?? 0, rows };
}

function offerTotal(quote) {
  let total = 0;
  for (const leg of quote.back ? [quote, quote.back] : [quote]) {
    if (leg.ok === false || leg.missing?.length || !leg.sale) return null;
    const amounts = leg.parts?.length ? leg.parts.map(p => p.total) : [leg.sale.totalSdg];
    if (!amounts.every(n => Number.isSafeInteger(n) && n > 0)) return null;
    total += amounts.reduce((sum, n) => sum + n, 0);
  }
  return total;
}

function lowerSale(quote, fare, sentAt, now, config, rates, rules) {
  // Mixed/return quotes lack individual fare IDs. Never compare just one leg
  // or the adult component against a family total.
  const s = quote.sale;
  if (!fare || quote.kind !== "SUPPLIER" || quote.back || quote.parts?.length > 1 ||
      !s.flightNumber || !s.airlineCode || fare.flightNumber !== s.flightNumber ||
      fare.airlineCode !== s.airlineCode || fare.origin !== s.origin || fare.destination !== s.destination ||
      fare.departDate.toISOString().slice(0, 10) !== String(s.departDate).slice(0, 10) ||
      fare.passengerType !== "ADULT" || !Number.isInteger(s.travelers) || s.travelers < 1 || s.travelers > 9 ||
      s.perTravelerSdg * s.travelers !== s.totalSdg ||
      (fare.seatsAvailable != null && fare.seatsAvailable < s.travelers) ||
      !(fare.observedAt > sentAt && fare.observedAt > new Date(s.observedAt) && fare.observedAt <= now)) return null;
  const part = quote.parts?.[0];
  if (part && (part.type !== "ADULT" || part.count !== s.travelers || part.total !== s.totalSdg)) return null;
  const current = quoteFare([fare], rates, rules, { now, travelers: s.travelers,
    maxAgeHours: config.fareMaxAgeHours, defaultMarginPercent: config.defaultMarginPercent });
  if (!current.ok || !(current.sale.totalSdg > 0 && current.sale.totalSdg < s.totalSdg)) return null;
  return { totalSdg: current.sale.totalSdg, observedAt: fare.observedAt };
}
