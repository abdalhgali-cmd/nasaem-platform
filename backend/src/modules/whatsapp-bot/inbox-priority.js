// Pure inbox projection. Never send a message or change the bot mode here.
export function priorityOf(message) {
  const s = (message.transcript || message.body || "").toLowerCase()
    .replace(/[أإآ]/g, "ا").replace(/[ً-ْـ]/g, "").replace(/ة/g, "ه")
    .replace(/[٠-٩]/g, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/\s+/g, " ").trim();
  const trip = s
    .replace(/بعد (?:بكره|بكرا|غدا)|(?:the )?day after tomorrow/g, "لاحقا")
    .replace(/(?:^|\s)(?:ما|مش|مو|م) (?:مسافر|ح?اسافر|حسافر|سفري|رحلتي|في المطار|بالمطار)/g, "");
  // A greeting or a name can precede a present-tense airport report.
  if (/(?:^|[\s،.!؟])انا (?:هس[عاهي]|حسي) (?:في مطار|بمطار) [ء-ي]+/.test(trip)) return 2;
  if (/^(?:انا )?(?:(?:هس[عاهي]|حسي) )?(?:في مطار|بمطار) (?:بورت سودان|اديس ابابا|[ء-ي]+)(?: هس[عاهي]| حسي)?[.!،]?$/.test(trip) && !/بكره|بكرا|غدا|لاحقا|امس/.test(trip)) return 2;
  if (/(?:انا |^)(?:(?:هس[عاهي]|حسي) )?(?:في المطار|بالمطار)(?! (?:بكره|بكرا|لاحقا|غدا))|(?:عالق|واقف|محتجز|مشكله).{0,18}المطار|المطار.{0,18}(?:عالق|واقف|محتجز)|stuck at the airport/.test(trip)) return 2;
  if (!/سفر|مسافر|سافر|رحل|طيران|اقلاع|تعميم|معبر|تذكر|مطار|طيارتي|الطياره|البوردنق|flight|travel/.test(trip)) return 0;
  // A request for today's price does not establish a departure date.
  const personal = /سفري|رحلتي|طيارتي|تذكرتي|تعميمي|مسافر|حا?سافر|داير[ه]? اسافر|my flight/.test(trip);
  if (!personal && /سعر|اسعار|بكم|بي كم|ب كم|تكلفه|بكام|price|how much/.test(trip)) return 0;
  if (personal && /بعد (?:[1-9]|1[0-9]|2[0-3]|تلاته?|ثلاثه?|اربعه?|خمسه?|سته?|سبعه?|تمانيه?|ثماني?ه?|تسعه?|عشره?)\s*ساع(?:ه|ات)(?![ء-ي])/.test(trip)) return 2;
  if (/اليوم|الل?يل[ها]|بعد (?:نص |ربع )?ساعه|بعد ساعتين|today|tonight/.test(trip)) return 2;
  if (/بكره|بكرا|غدا|tomorrow/.test(trip)) return 1;
  return /هس[عاهي]|حسي/.test(trip) && (personal || /المطار|معبر|اقلاع|البوردنق/.test(trip)) ? 2 : 0;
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

export function hasUnreadVoice(messages, texts) {
  return messages.some((m, i) => m.kind === "AUDIO" && !texts[i]?.trim());
}
