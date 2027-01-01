// Pure inbox projection. Never send a message or change the bot mode here.
export function priorityOf(message) {
  const s = (message.transcript || message.body || "").toLowerCase()
    .replace(/[أإآ]/g, "ا").replace(/[ً-ْـ]/g, "").replace(/ة/g, "ه")
    .replace(/\s+/g, " ").replace(/بعد (بكره|بكرا|غدا|tomorrow)/g, "");
  if (/انا (هس[عاه] )?(في المطار|بالمطار)|عالق.{0,15}المطار|مشكله.{0,15}المطار|stuck at the airport/.test(s)) return 2;
  if (!/سفر|مسافر|رحل|طيران|اقلاع|تعميم|معبر|تذكر|المطار|flight|travel/.test(s)) return 0;
  if (/اليوم|الليله|هسي|هسه|هسع|today|tonight/.test(s)) return 2;
  return /بكره|بكرا|غدا|tomorrow/.test(s) ? 1 : 0;
}

export function pendingAlerts(messages, now) {
  const alerts = new Map();
  // Newest first. A reply only covers messages present when staff composed it.
  const answered = new Set();
  for (const m of messages) {
    const id = m.conversationId;
    if (answered.has(id)) continue;
    if (m.author === "STAFF" && m.status === "SENT" && !m.error && m.meta?.deliveryStatus !== "failed" && !m.meta?.simulated) answered.add(id);
    if (m.author !== "CUSTOMER") continue;
    const level = priorityOf(m);
    if (!level) continue;
    const since = m.createdAt.getTime();
    alerts.set(id, { level: Math.max(level, alerts.get(id)?.level || 0), since,
      minutes: Math.floor((now - since) / 60000) });
  }
  return alerts;
}

export function alertFor(alert, manager, mine) {
  if (!alert) return null;
  return { ...alert, mine, escalated: manager && alert.minutes >= 10 };
}

export async function inboxAlerts(db, now, mode = null) {
  // Use the time index and the conversation/createdAt index. Only unmatched
  // inbound text crosses the DB boundary. A delayed send cannot clear a
  // message that arrived after the staff member composed the reply.
  const messages = await db.$queryRaw`
    SELECT m."conversationId", m."createdAt", m.author, m.body, m.transcript
    FROM "WaMessage" m
    JOIN "WaConversation" c ON c.id = m."conversationId"
    WHERE m."createdAt" >= ${new Date(now - 48 * 3600000)}
      AND m.direction = 'INBOUND' AND m.author = 'CUSTOMER'
      AND (${mode}::text IS NULL OR c.mode = ${mode})
      AND NOT EXISTS (
        SELECT 1 FROM "WaMessage" r
        WHERE r."conversationId" = m."conversationId" AND r."createdAt" > m."createdAt"
          AND r.direction = 'OUTBOUND' AND r.author = 'STAFF' AND r.status = 'SENT'
          AND r.error IS NULL AND (r.meta->>'deliveryStatus') IS DISTINCT FROM 'failed'
          AND (r.meta->>'simulated') IS DISTINCT FROM 'true'
      )
    ORDER BY m."createdAt" DESC, m.id DESC`;
  return pendingAlerts(messages, now);
}
