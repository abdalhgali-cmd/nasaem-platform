// «نسيم» configuration, read from the environment on every call so tests and
// operators can change it without a restart. Nothing here is a secret that
// is ever returned by an API: botStatus() reports only booleans.
import { isProductionDeployment } from "../../config/deployment.js";
import { normalizePhone } from "../../utils/phone.js";
import { DEFAULT_MODELS } from "./ai.js";

const int = (value, fallback, min = 0) => {
  const n = Number(value);
  return Number.isFinite(n) && n >= min ? Math.floor(n) : fallback;
};

// A placeholder left in a secret variable (e.g. "PASTE_APP_SECRET_HERE") is
// treated as unset: a known string must never become the webhook signing
// secret or the API token.
const PLACEHOLDER = /^(paste[_-]|changeme|your[_-]|xxx|<)/i;
export function isPlaceholder(value) {
  return PLACEHOLDER.test(String(value || "").trim());
}
const secretValue = (...values) => {
  for (const value of values) {
    const text = String(value || "").trim();
    if (text) return isPlaceholder(text) ? "" : text;
  }
  return "";
};

const num = (value, fallback, min = 0) => {
  const n = Number(value);
  return value !== undefined && value !== "" && Number.isFinite(n) && n >= min ? n : fallback;
};

function aiSettings(env) {
  const chosen = String(env.WHATSAPP_BOT_AI_PROVIDER || "").toLowerCase();
  const anthropicKey = secretValue(env.ANTHROPIC_API_KEY, env.ANTHROPIC_AUTH_TOKEN);
  const openaiKey = secretValue(env.OPENAI_API_KEY);
  const provider = chosen === "openai" ? "openai" : chosen === "anthropic" || (!chosen && anthropicKey) ? "anthropic" : "";
  const hasKey = provider === "openai" ? Boolean(openaiKey) : provider === "anthropic" ? Boolean(anthropicKey) : false;
  const defaults = DEFAULT_MODELS[provider] || DEFAULT_MODELS.anthropic;
  let prices = {};
  try { prices = env.WHATSAPP_BOT_AI_PRICES ? JSON.parse(env.WHATSAPP_BOT_AI_PRICES) : {}; } catch { prices = {}; }
  return {
    aiProvider: provider || null,
    llmEnabled: hasKey && String(env.WHATSAPP_BOT_LLM || "true").toLowerCase() !== "false",
    // Economy model for every message; the strong one only for hard ones.
    llmModel: env.WHATSAPP_BOT_MODEL || defaults.economy,
    llmStrongModel: env.WHATSAPP_BOT_MODEL_STRONG || defaults.strong,
    openaiKey: provider === "openai" ? openaiKey : "",
    openaiBaseUrl: (env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, ""),
    openaiReasoning: env.WHATSAPP_BOT_OPENAI_REASONING ?? "low",
    aiPrices: prices && typeof prices === "object" ? prices : {},
    // Spending caps (USD). Past one, «نسيم» answers with the rules alone.
    aiDailyBudgetUsd: num(env.WHATSAPP_BOT_AI_DAILY_BUDGET_USD, 2),
    aiMonthlyBudgetUsd: num(env.WHATSAPP_BOT_AI_MONTHLY_BUDGET_USD, 30),
    aiMaxCallsPerConversationDay: int(env.WHATSAPP_BOT_AI_MAX_CALLS_PER_CONVERSATION_DAY, 40),
  };
}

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
    verifyToken: secretValue(env.WHATSAPP_BOT_VERIFY_TOKEN),
    appSecret: secretValue(env.WHATSAPP_APP_SECRET),
    token: secretValue(env.WHATSAPP_BOT_API_TOKEN, env.WHATSAPP_API_TOKEN),
    phoneNumberId: env.WHATSAPP_BOT_PHONE_NUMBER_ID || env.WHATSAPP_PHONE_NUMBER_ID || "",
    graphVersion: env.WHATSAPP_GRAPH_VERSION || "v21.0",
    graphBaseUrl: (env.WHATSAPP_GRAPH_BASE_URL || "https://graph.facebook.com").replace(/\/$/, ""),
    ingestToken: env.FARE_INGEST_TOKEN || "",
    // Language model (dialect understanding and reply wording), see ai.js.
    // Anthropic when its key is set, OpenAI only when chosen explicitly
    // (WHATSAPP_BOT_AI_PROVIDER=openai + OPENAI_API_KEY): an OpenAI key set for
    // voice alone never turns on a second paid service. Optional: without a
    // provider the rules run.
    ...aiSettings(env),
    // The model also words the replies (facts locked, see nlu.js phraseReply).
    llmReplies: String(env.WHATSAPP_BOT_LLM_REPLIES || "true").toLowerCase() !== "false",
    llmTimeoutMs: int(env.WHATSAPP_BOT_LLM_TIMEOUT_MS, 20000, 1000),
    // Speech to text for voice notes: any OpenAI-compatible
    // /audio/transcriptions endpoint (hosted Whisper, Groq, a local
    // faster-whisper server). Optional: without it the customer is asked to
    // type, and staff see the voice note flagged.
    // WHATSAPP_BOT_STT=openai uses OpenAI's endpoint and OPENAI_API_KEY; it
    // is off unless set (a paid service is never turned on by default).
    // Default model gpt-transcribe ($0.0045/min, OpenAI pricing 2026-12):
    // whisper-1 and gpt-4o-transcribe are deprecated, removed 2027-02-26.
    sttUrl: env.WHATSAPP_BOT_STT_URL || (String(env.WHATSAPP_BOT_STT || "").toLowerCase() === "openai" ? "https://api.openai.com/v1/audio/transcriptions" : ""),
    sttKey: secretValue(env.WHATSAPP_BOT_STT_KEY, String(env.WHATSAPP_BOT_STT || "").toLowerCase() === "openai" ? env.OPENAI_API_KEY : ""),
    sttModel: env.WHATSAPP_BOT_STT_MODEL || "gpt-transcribe",
    sttPrompt: env.WHATSAPP_BOT_STT_PROMPT || "",
    // Daily cap on transcribed voice minutes (cost ≈ minutes × $0.0045).
    sttDailyMinutes: num(env.WHATSAPP_BOT_STT_DAILY_MINUTES, 60),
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
    languageModel: config.llmEnabled ? `${config.aiProvider}: ${config.llmModel} / ${config.llmStrongModel}` : null,
    aiDailyBudgetUsd: config.aiDailyBudgetUsd,
    aiMonthlyBudgetUsd: config.aiMonthlyBudgetUsd,
    sttDailyMinutes: config.sttDailyMinutes,
    voiceTranscription: Boolean(config.sttUrl),
    fareIngestConfigured: Boolean(config.ingestToken),
    fareMaxAgeHours: config.fareMaxAgeHours,
    handoffIdleMinutes: config.handoffIdleMinutes,
  };
}

// Startup report of the secret variables, without their values: which are
// missing, which still hold a placeholder, and whether the App Secret has
// Meta's format (32 hex characters).
export function secretsReport(env = process.env) {
  const names = ["WHATSAPP_BOT_API_TOKEN", "WHATSAPP_APP_SECRET", "WHATSAPP_BOT_VERIFY_TOKEN"];
  const report = { missing: [], placeholder: [] };
  for (const name of names) {
    const value = String(env[name] || "").trim();
    if (!value) report.missing.push(name);
    else if (isPlaceholder(value)) report.placeholder.push(name);
  }
  const appSecret = String(env.WHATSAPP_APP_SECRET || "").trim();
  report.appSecretFormatOk = /^[0-9a-f]{32}$/i.test(appSecret);
  return report;
}
