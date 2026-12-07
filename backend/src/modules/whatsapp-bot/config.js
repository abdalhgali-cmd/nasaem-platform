// «نسيم» configuration, read from the environment on every call so tests and
// operators can change it without a restart. Nothing here is a secret that
// is ever returned by an API: botStatus() reports only booleans.
import { isProductionDeployment } from "../../config/deployment.js";
import { normalizePhone } from "../../utils/phone.js";

const int = (value, fallback, min = 0) => {
  const n = Number(value);
  return Number.isFinite(n) && n >= min ? Math.floor(n) : fallback;
};

export function botConfig(env = process.env) {
  const allowList = String(env.WHATSAPP_BOT_ALLOWED_NUMBERS || "")
    .split(/[,\s]+/)
    .map((n) => normalizePhone(n))
    .filter(Boolean);
  return {
    // Hard switch. Without it the webhook still stores messages (nothing is
    // lost) but «نسيم» never answers.
    enabled: String(env.WHATSAPP_BOT_ENABLED || "").toLowerCase() === "true",
    // Test mode: answer only the numbers in WHATSAPP_BOT_ALLOWED_NUMBERS.
    // Always on outside production; on production it needs an explicit
    // WHATSAPP_BOT_TEST_MODE=false (owner approval to go live).
    testMode: !isProductionDeployment(env) || String(env.WHATSAPP_BOT_TEST_MODE || "true").toLowerCase() !== "false",
    allowList,
    verifyToken: env.WHATSAPP_BOT_VERIFY_TOKEN || "",
    appSecret: env.WHATSAPP_APP_SECRET || "",
    token: env.WHATSAPP_BOT_API_TOKEN || env.WHATSAPP_API_TOKEN || "",
    phoneNumberId: env.WHATSAPP_BOT_PHONE_NUMBER_ID || env.WHATSAPP_PHONE_NUMBER_ID || "",
    graphVersion: env.WHATSAPP_GRAPH_VERSION || "v21.0",
    graphBaseUrl: (env.WHATSAPP_GRAPH_BASE_URL || "https://graph.facebook.com").replace(/\/$/, ""),
    ingestToken: env.FARE_INGEST_TOKEN || "",
    // Claude (dialect understanding). Optional: without a key the rules run.
    llmEnabled: Boolean(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN) && String(env.WHATSAPP_BOT_LLM || "true").toLowerCase() !== "false",
    llmModel: env.WHATSAPP_BOT_MODEL || "claude-opus-5-5",
    llmTimeoutMs: int(env.WHATSAPP_BOT_LLM_TIMEOUT_MS, 20000, 1000),
    // Speech to text for voice notes: any OpenAI-compatible
    // /audio/transcriptions endpoint (hosted Whisper, Groq, a local
    // faster-whisper server). Optional: without it the customer is asked to
    // type, and staff see the voice note flagged.
    sttUrl: env.WHATSAPP_BOT_STT_URL || "",
    sttKey: env.WHATSAPP_BOT_STT_KEY || "",
    sttModel: env.WHATSAPP_BOT_STT_MODEL || "whisper-1",
    // Fares older than this are never quoted (the monitors run on the office
    // computer; when it is off, prices go stale and staff answer instead).
    fareMaxAgeHours: int(env.WHATSAPP_BOT_FARE_MAX_AGE_HOURS, 24, 1),
    defaultMarginPercent: Number.isFinite(Number(env.WHATSAPP_BOT_DEFAULT_MARGIN_PERCENT)) && env.WHATSAPP_BOT_DEFAULT_MARGIN_PERCENT !== ""
      ? Number(env.WHATSAPP_BOT_DEFAULT_MARGIN_PERCENT)
      : null,
    // Several quick messages are answered once, after this pause.
    debounceMs: int(env.WHATSAPP_BOT_DEBOUNCE_MS, 2500),
    // A conversation taken over by staff returns to the bot after this many
    // minutes without a staff message (0 = never automatically).
    handoffIdleMinutes: int(env.WHATSAPP_BOT_HANDOFF_IDLE_MINUTES, 240),
    // Unsent replies older than this are not sent late (they would answer a
    // question the customer already moved on from); staff are alerted.
    replyExpiryMinutes: int(env.WHATSAPP_BOT_REPLY_EXPIRY_MINUTES, 120, 1),
    maxSendAttempts: int(env.WHATSAPP_BOT_MAX_SEND_ATTEMPTS, 6, 1),
    agencyName: env.WHATSAPP_BOT_AGENCY_NAME || "نسائم الحرمين للسفر والسياحة",
  };
}

export function canSend(config = botConfig()) {
  return Boolean(config.token && config.phoneNumberId);
}

// Whether «نسيم» may answer this sender right now (independent of the
// conversation's own BOT/HUMAN mode).
export function mayAnswer(waId, config = botConfig()) {
  if (!config.enabled) return false;
  if (config.testMode) return config.allowList.includes(normalizePhone(waId));
  return true;
}

export function botStatus(config = botConfig()) {
  return {
    enabled: config.enabled,
    testMode: config.testMode,
    allowListCount: config.allowList.length,
    sendingConfigured: canSend(config),
    webhookVerifyConfigured: Boolean(config.verifyToken),
    signatureCheckConfigured: Boolean(config.appSecret),
    languageModel: config.llmEnabled ? config.llmModel : null,
    voiceTranscription: Boolean(config.sttUrl),
    fareIngestConfigured: Boolean(config.ingestToken),
    fareMaxAgeHours: config.fareMaxAgeHours,
    handoffIdleMinutes: config.handoffIdleMinutes,
  };
}
