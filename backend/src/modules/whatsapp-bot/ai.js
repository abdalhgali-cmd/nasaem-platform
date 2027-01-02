// The language model behind «نسيم», from any of two providers, within a
// budget.
//
// - Provider: Anthropic or OpenAI (WHATSAPP_BOT_AI_PROVIDER). Nothing else in
//   «نسيم» knows which one runs: nlu.js asks for JSON against a schema.
// - Two models: an economy one for ordinary messages and a stronger one only
//   for messages the rules found hard (long, several services, a correction,
//   or not understood). Wording a reply always uses the economy model.
// - Cost caps: every call's tokens are priced and added to a daily and a
//   monthly total (Setting `whatsapp_bot_ai_usage`), and each conversation has
//   a daily call limit. Past a cap «نسيم» runs on the rules alone (it still
//   answers; prices never come from a model anyway). Voice transcription has
//   its own daily minutes cap.
// - Off unless a provider and its key are configured: a paid service is never
//   turned on by default.
import Anthropic from "@anthropic-ai/sdk";
import prisma from "../../config/database.js";

export const USAGE_KEY = "whatsapp_bot_ai_usage";

// USD per million tokens [input, output]. Anthropic: Claude API pricing
// (2026-12). OpenAI: gpt-5-mini/nano as listed for 2026-11/12; gpt-5 as last
// published. Override or add with WHATSAPP_BOT_AI_PRICES='{"model":[in,out]}'.
// A model not listed is counted at a deliberately high price, so an unknown
// model cannot run past the budget unnoticed.
export const DEFAULT_PRICES = Object.freeze({
  "claude-haiku-5-5": [0.10, 0.50],
  "claude-sonnet-5-5": [2, 10],
  "claude-opus-5-5": [4, 20],
  "gpt-5-nano": [0.05, 0.40],
  "gpt-5-mini": [0.25, 2.00],
  "gpt-5": [1.25, 10],
});
const UNKNOWN_PRICE = [10, 50];
export const DEFAULT_MODELS = Object.freeze({
  anthropic: { economy: "claude-haiku-5-5", strong: "claude-sonnet-5-5" },
  openai: { economy: "gpt-5-mini", strong: "gpt-5" },
});
// Voice: USD per minute (OpenAI gpt-transcribe, 2026-12).
export const STT_PRICE_PER_MINUTE = Object.freeze({ "gpt-transcribe": 0.0045, "gpt-live-transcribe": 0.017 });

export function priceOf(model, config) {
  return config.aiPrices?.[model] || DEFAULT_PRICES[model] || UNKNOWN_PRICE;
}
export function costOf(model, usage, config) {
  const [input, output] = priceOf(model, config);
  return ((usage.input || 0) * input + (usage.output || 0) * output) / 1_000_000;
}

// ── clients (replaceable in tests) ───────────────────────────────────────
let anthropicClient = null;
let openaiFetch = (...args) => fetch(...args);
export function setAnthropicClient(fake) { anthropicClient = fake; }
export function setOpenAIFetch(fake) { openaiFetch = fake || ((...args) => fetch(...args)); }
function anthropic(config) {
  if (!anthropicClient) anthropicClient = new Anthropic({ timeout: config.llmTimeoutMs, maxRetries: 1 });
  return anthropicClient;
}

async function callAnthropic({ config, model, system, user, schema, maxTokens }) {
  const response = await anthropic(config).messages.create({
    model,
    max_tokens: maxTokens,
    output_config: { effort: "low", format: { type: "json_schema", schema } },
    system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: user }],
  });
  if (response.stop_reason === "refusal" || response.stop_reason === "max_tokens") throw new Error(`model stop: ${response.stop_reason}`);
  const text = response.content.find((block) => block.type === "text")?.text || "";
  const u = response.usage || {};
  return { text, usage: { input: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0), output: u.output_tokens || 0 } };
}

async function callOpenAI({ config, model, system, user, schema, maxTokens }) {
  const body = {
    model,
    messages: [{ role: "system", content: system }, { role: "user", content: user }],
    response_format: { type: "json_schema", json_schema: { name: "naseem", strict: true, schema } },
    max_completion_tokens: maxTokens,
  };
  if (/^(gpt-5|o\d)/.test(model) && config.openaiReasoning) body.reasoning_effort = config.openaiReasoning;
  const response = await openaiFetch(`${config.openaiBaseUrl}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${config.openaiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(config.llmTimeoutMs),
  });
  if (!response.ok) throw new Error(`openai ${response.status}`);
  const data = await response.json();
  const choice = data.choices?.[0];
  if (!choice || choice.finish_reason === "length" || choice.message?.refusal) throw new Error(`model stop: ${choice?.finish_reason || "none"}`);
  return { text: choice.message?.content || "", usage: { input: data.usage?.prompt_tokens || 0, output: data.usage?.completion_tokens || 0 } };
}

// ── usage and budget ─────────────────────────────────────────────────────
const sudanDay = (now) => new Date(now.getTime() + 2 * 3600 * 1000).toISOString().slice(0, 10);

export async function readUsage(now = new Date(), db = prisma) {
  const row = await db.setting.findUnique({ where: { key: USAGE_KEY } });
  let u = {};
  try { u = row ? JSON.parse(row.value) : {}; } catch { u = {}; }
  const day = sudanDay(now);
  const month = day.slice(0, 7);
  return {
    day, month,
    dayUsd: u.day === day ? Number(u.dayUsd) || 0 : 0,
    monthUsd: u.month === month ? Number(u.monthUsd) || 0 : 0,
    dayCalls: u.day === day ? Number(u.dayCalls) || 0 : 0,
    sttMinutesDay: u.day === day ? Number(u.sttMinutesDay) || 0 : 0,
    byModel: u.month === month && u.byModel && typeof u.byModel === "object" ? u.byModel : {},
  };
}

async function addUsage({ model = null, usd = 0, sttMinutes = 0, now = new Date() }) {
  const u = await readUsage(now);
  const next = {
    day: u.day, month: u.month,
    dayUsd: u.dayUsd + usd, monthUsd: u.monthUsd + usd,
    dayCalls: u.dayCalls + (model ? 1 : 0),
    sttMinutesDay: u.sttMinutesDay + sttMinutes,
    byModel: { ...u.byModel },
  };
  if (model) next.byModel[model] = { calls: (u.byModel[model]?.calls || 0) + 1, usd: (u.byModel[model]?.usd || 0) + usd };
  const value = JSON.stringify(next);
  await prisma.setting.upsert({ where: { key: USAGE_KEY }, update: { value }, create: { key: USAGE_KEY, value } });
  return next;
}

// Whether a model call may be made now. `conversationCalls` is this
// conversation's model calls today (kept in its slots by bot.service.js).
export async function aiAllowed(config, { conversationCalls = 0, now = new Date() } = {}) {
  if (!config.llmEnabled) return { ok: false, reason: "OFF" };
  if (conversationCalls >= config.aiMaxCallsPerConversationDay) return { ok: false, reason: "CONVERSATION_CAP" };
  const u = await readUsage(now);
  if (u.dayUsd >= config.aiDailyBudgetUsd) return { ok: false, reason: "DAILY_BUDGET" };
  if (u.monthUsd >= config.aiMonthlyBudgetUsd) return { ok: false, reason: "MONTHLY_BUDGET" };
  return { ok: true };
}

export async function sttAllowed(config, { now = new Date(), minutes = 0 } = {}) {
  if (!config.sttUrl) return false;
  const u = await readUsage(now);
  return u.sttMinutesDay + minutes <= config.sttDailyMinutes && u.monthUsd < config.aiMonthlyBudgetUsd;
}
export async function recordStt(config, minutes, now = new Date()) {
  const usd = minutes * (STT_PRICE_PER_MINUTE[config.sttModel] ?? 0.02);
  return addUsage({ usd, sttMinutes: minutes, now });
}

// One JSON answer from the configured provider. `tier` is "economy" or
// "strong". Throws on any failure (callers fall back to the rules/template).
export async function completeJson({ config, tier = "economy", system, user, schema, maxTokens = 1024, now = new Date() }) {
  const model = tier === "strong" ? config.llmStrongModel : config.llmModel;
  const call = config.aiProvider === "openai" ? callOpenAI : callAnthropic;
  const { text, usage } = await call({ config, model, system, user, schema, maxTokens });
  const usd = costOf(model, usage, config);
  await addUsage({ model, usd, now }).catch((error) => console.warn("[whatsapp-bot] AI usage not recorded:", error?.message));
  return { json: JSON.parse(text || ""), model, usd };
}
