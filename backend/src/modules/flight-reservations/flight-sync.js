// Reading schedules and fares from connected airline sources on a timetable,
// never per customer search. The queue is a table, so a restart loses
// nothing; near and high-demand flights are read more often; a source that
// keeps failing is paused on its own while the others go on. A push source
// (the monitor on the agency's computer) reports through the fare ingest and
// only its health is kept here.
import { z } from "zod";
import prisma from "../../config/database.js";
import { defineJsonSetting } from "../../utils/json-setting.js";
import { parseDateOnly, todayInKhartoum } from "../egypt-clearance/egypt-approval-rules.js";
import { ingestFares } from "../whatsapp-bot/fare-store.js";
import { flightProvider, flightProviders } from "./flight-providers.js";

const code = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "رمز المطار 3 أحرف");
export const syncSetting = defineJsonSetting({
  name: "flights.sync",
  auditAction: "FLIGHT_SYNC_SETTINGS_UPDATED",
  schema: z.object({
    enabled: z.boolean(),
    routes: z.array(z.object({ origin: code, destination: code, highDemand: z.boolean().default(false) }).strict().refine((r) => r.origin !== r.destination, "المطاران متطابقان")).max(40),
    // How far ahead, and how often by how near the departure is.
    horizonDays: z.number().int().min(7).max(180),
    nearDays: z.number().int().min(1).max(30), nearEveryMinutes: z.number().int().min(15).max(1440),
    midDays: z.number().int().min(2).max(90), midEveryMinutes: z.number().int().min(30).max(2880), farEveryMinutes: z.number().int().min(60).max(10080),
    highDemandEveryMinutes: z.number().int().min(15).max(1440),
    requestsPerMinute: z.number().int().min(1).max(60), maxFailures: z.number().int().min(1).max(20), suspendMinutes: z.number().int().min(5).max(1440),
  }).strict(),
  defaults: { enabled: true, routes: [], horizonDays: 60, nearDays: 7, nearEveryMinutes: 60, midDays: 30, midEveryMinutes: 360, farEveryMinutes: 1440, highDemandEveryMinutes: 60, requestsPerMinute: 10, maxFailures: 5, suspendMinutes: 60 },
  check: (v) => (v.midDays <= v.nearDays ? { code: "RANGES_INVALID", message: "المدى المتوسط يجب أن يكون أبعد من القريب." } : null),
});

const WINDOW = 7;
const minutes = (n) => n * 60_000;
const at = (day) => new Date(`${day}T00:00:00.000Z`);
const dayAfter = (day, n) => new Date(at(day).getTime() + n * 86_400_000).toISOString().slice(0, 10);

export function syncInterval(settings, windowStart, highDemand, now = new Date()) {
  const away = Math.round((at(windowStart) - at(todayInKhartoum(now))) / 86_400_000);
  const base = away <= settings.nearDays ? settings.nearEveryMinutes : away <= settings.midDays ? settings.midEveryMinutes : settings.farEveryMinutes;
  return highDemand ? Math.min(base, settings.highDemandEveryMinutes) : base;
}
/** Minutes before the next try: 2, 4, 8 … up to 6 hours. */
export const backoff = (attempts) => Math.min(360, 2 ** Math.max(1, attempts));

export async function recordProvider(codeName, { ok, error = null, settings = null, now = new Date() }) {
  if (ok) return prisma.flightProviderState.upsert({ where: { code: codeName }, create: { code: codeName, lastSuccessAt: now }, update: { lastSuccessAt: now, consecutiveFailures: 0, suspendedUntil: null } });
  const state = await prisma.flightProviderState.upsert({ where: { code: codeName }, create: { code: codeName, lastErrorAt: now, lastError: error, consecutiveFailures: 1 }, update: { lastErrorAt: now, lastError: error, consecutiveFailures: { increment: 1 } } });
  if (settings && state.consecutiveFailures >= settings.maxFailures) return prisma.flightProviderState.update({ where: { code: codeName }, data: { suspendedUntil: new Date(now.getTime() + minutes(settings.suspendMinutes)) } });
  return state;
}

/** One row per source, route and week; equal requests share a row. */
export async function planSync({ now = new Date(), organizationId = null, env = process.env } = {}) {
  const settings = await syncSetting.read(organizationId);
  if (!settings.enabled) return 0;
  const today = todayInKhartoum(now);
  const data = flightProviders().filter((p) => p.capabilities.schedule && p.connected(env)).flatMap((p) => settings.routes.flatMap((route) =>
    Array.from({ length: Math.ceil(settings.horizonDays / WINDOW) }, (_, i) => ({ provider: p.code, origin: route.origin, destination: route.destination, highDemand: route.highDemand, windowStart: at(dayAfter(today, i * WINDOW)), windowDays: WINDOW, nextRunAt: now }))));
  await prisma.flightSyncJob.deleteMany({ where: { windowStart: { lt: at(dayAfter(today, -WINDOW)) } } });
  // Windows are aligned to the day they were planned on: only plan where none covers it yet.
  const existing = await prisma.flightSyncJob.findMany({ where: { windowStart: { gt: at(dayAfter(today, -WINDOW)) } }, select: { provider: true, origin: true, destination: true, windowStart: true } });
  const covered = (row) => existing.some((e) => e.provider === row.provider && e.origin === row.origin && e.destination === row.destination && Math.abs(e.windowStart - row.windowStart) < WINDOW * 86_400_000 && e.windowStart <= row.windowStart);
  const missing = data.filter((row) => !covered(row));
  return missing.length ? (await prisma.flightSyncJob.createMany({ data: missing, skipDuplicates: true })).count : 0;
}

export async function runSync({ now = new Date(), organizationId = null, env = process.env } = {}) {
  const settings = await syncSetting.read(organizationId);
  const result = { done: 0, failed: 0 };
  if (!settings.enabled) return result;
  // A read interrupted by a restart is due again.
  await prisma.flightSyncJob.updateMany({ where: { status: "RUNNING", startedAt: { lt: new Date(now.getTime() - minutes(15)) } }, data: { status: "QUEUED" } });
  for (const { code: providerCode } of flightProviders().filter((p) => p.capabilities.schedule && p.connected(env))) {
    const provider = flightProvider(providerCode);
    const due = await prisma.flightSyncJob.findMany({ where: { provider: providerCode, status: "QUEUED", nextRunAt: { lte: now } }, orderBy: [{ highDemand: "desc" }, { nextRunAt: "asc" }], take: settings.requestsPerMinute });
    for (const job of due) {
      const state = await prisma.flightProviderState.findUnique({ where: { code: providerCode } });
      if (state?.suspendedUntil && state.suspendedUntil > now) break; // this source only
      const claimed = await prisma.flightSyncJob.updateMany({ where: { id: job.id, status: "QUEUED" }, data: { status: "RUNNING", startedAt: now, attempts: { increment: 1 } } });
      if (!claimed.count) continue;
      const windowStart = job.windowStart.toISOString().slice(0, 10);
      try {
        const fares = await provider.fetchSchedule({ origin: job.origin, destination: job.destination, from: windowStart, days: job.windowDays });
        if (fares.length) await ingestFares(fares, { now });
        await prisma.flightSyncJob.update({ where: { id: job.id }, data: { status: "QUEUED", attempts: 0, lastError: null, lastSuccessAt: now, nextRunAt: new Date(now.getTime() + minutes(syncInterval(settings, windowStart, job.highDemand, now))) } });
        await recordProvider(providerCode, { ok: true, now });
        result.done += 1;
      } catch (error) {
        const message = String(error?.message || "unknown").slice(0, 200);
        await prisma.flightSyncJob.update({ where: { id: job.id }, data: { status: "QUEUED", lastError: message, nextRunAt: new Date(now.getTime() + minutes(backoff(job.attempts + 1))) } });
        await recordProvider(providerCode, { ok: false, error: message, settings, now });
        result.failed += 1;
      }
    }
  }
  return result;
}

/** The monitors on the agency's computer push their readings (whatsapp-bot fares/ingest). */
export async function recordPush(fares, now = new Date()) {
  for (const source of new Set(fares.map((f) => f.source))) if (flightProvider(source)) await recordProvider(source, { ok: true, now }).catch(() => {});
}

export async function providerOverview(organizationId, env = process.env) {
  const [states, settings, pushed, jobs] = await Promise.all([
    prisma.flightProviderState.findMany(), syncSetting.read(organizationId),
    prisma.supplierFare.groupBy({ by: ["source"], _max: { observedAt: true }, _count: { _all: true } }),
    prisma.flightSyncJob.groupBy({ by: ["provider"], _count: { _all: true } }),
  ]);
  return { settings, providers: flightProviders().map((p) => {
    const state = states.find((s) => s.code === p.code);
    const push = pushed.find((s) => s.source === p.code);
    return {
      code: p.code, label: p.label, airlineCodes: p.airlineCodes, connected: p.connected(env), testDouble: Boolean(p.testDouble), capabilities: p.capabilities, requirements: p.connected(env) ? [] : p.requirements,
      autoTicketing: state?.autoTicketing || false, lastSuccessAt: state?.lastSuccessAt || null, lastErrorAt: state?.lastErrorAt || null, lastError: state?.lastError || null, suspendedUntil: state?.suspendedUntil || null,
      monitorFares: push?._count._all || 0, monitorLastReadingAt: push?._max.observedAt || null, scheduledReads: jobs.find((j) => j.provider === p.code)?._count._all || 0,
    };
  }) };
}
/** The owner's switch. Refused for a source without a verified ticketing link. */
export async function setAutoTicketing(codeName, enabled, { userId, organizationId, env = process.env }) {
  const provider = flightProvider(codeName);
  if (!provider) return { error: "NOT_FOUND" };
  if (enabled && !(provider.capabilities.ticket && provider.connected(env) && !provider.testDouble)) return { error: "PROVIDER_NOT_CONNECTED", message: "لا يوجد ربط مؤكد مع هذه الشركة؛ يبقى إصدار التذاكر يدويًا." };
  return prisma.$transaction(async (tx) => {
    const state = await tx.flightProviderState.upsert({ where: { code: codeName }, create: { code: codeName, autoTicketing: enabled }, update: { autoTicketing: enabled } });
    await tx.activityLog.create({ data: { userId, organizationId, action: "FLIGHT_AUTO_TICKETING", entity: "FlightProviderState", entityId: codeName, newValue: { enabled } } });
    return { state };
  });
}
export const validDay = (day) => Boolean(parseDateOnly(day || ""));
