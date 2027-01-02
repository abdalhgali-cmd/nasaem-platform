// «نسيم»'s language model: Anthropic or OpenAI, an economy model for ordinary
// messages and a strong one only for hard ones, and spending caps (daily,
// monthly, per conversation, voice minutes). Fake clients only: no paid
// service is called.
import "./env.js";
import { after, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import prisma from "../src/config/database.js";
import { botConfig } from "../src/modules/whatsapp-bot/config.js";
import { USAGE_KEY, aiAllowed, costOf, readUsage, recordStt, setAnthropicClient, setOpenAIFetch, sttAllowed } from "../src/modules/whatsapp-bot/ai.js";
import { needsStrongModel, phraseReply, understand } from "../src/modules/whatsapp-bot/nlu.js";
import { understandWithRules } from "../src/modules/whatsapp-bot/dialect.js";

const EXTRACTION = { intent: "FLIGHT", origin: "KRT", destination: "JED", date: null, returnDate: null, travelers: 2, adults: null, children: null, infants: null, airline: null, entryMode: null, roundTrip: false, asksPrice: true, unclearPlace: null };

function fakeOpenAI(content, calls, usage = { prompt_tokens: 1000, completion_tokens: 200 }) {
  return async (url, options) => {
    calls.push({ url, headers: options.headers, body: JSON.parse(options.body) });
    return new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(content) } }], usage }), { status: 200 });
  };
}

describe("«نسيم» AI providers, models and spending caps", () => {
  beforeEach(async () => { await prisma.setting.deleteMany({ where: { key: USAGE_KEY } }); });
  after(async () => {
    await prisma.setting.deleteMany({ where: { key: USAGE_KEY } });
    setOpenAIFetch(null);
    setAnthropicClient(null);
  });

  test("no provider, or an OpenAI key set only for voice, never turns the language model on", () => {
    assert.equal(botConfig({}).llmEnabled, false);
    assert.equal(botConfig({ OPENAI_API_KEY: "sk-test", WHATSAPP_BOT_STT: "openai" }).llmEnabled, false);
    assert.equal(botConfig({ WHATSAPP_BOT_AI_PROVIDER: "openai" }).llmEnabled, false, "no key");
    assert.equal(botConfig({ WHATSAPP_BOT_AI_PROVIDER: "openai", OPENAI_API_KEY: "PASTE_KEY_HERE" }).llmEnabled, false, "placeholder key");
  });

  test("economy and strong defaults per provider, and the operator's choice", () => {
    const a = botConfig({ ANTHROPIC_API_KEY: "k" });
    assert.deepEqual([a.aiProvider, a.llmModel, a.llmStrongModel], ["anthropic", "claude-haiku-5-5", "claude-sonnet-5-5"]);
    const o = botConfig({ WHATSAPP_BOT_AI_PROVIDER: "openai", OPENAI_API_KEY: "k" });
    assert.deepEqual([o.aiProvider, o.llmModel, o.llmStrongModel], ["openai", "gpt-5-mini", "gpt-5"]);
    const c = botConfig({ WHATSAPP_BOT_AI_PROVIDER: "openai", OPENAI_API_KEY: "k", WHATSAPP_BOT_MODEL: "gpt-5-nano", WHATSAPP_BOT_MODEL_STRONG: "gpt-5-mini" });
    assert.deepEqual([c.llmModel, c.llmStrongModel], ["gpt-5-nano", "gpt-5-mini"]);
  });

  test("OpenAI: strict JSON schema, economy model for an ordinary message, cost recorded", async () => {
    const calls = [];
    setOpenAIFetch(fakeOpenAI(EXTRACTION, calls));
    const config = botConfig({ WHATSAPP_BOT_AI_PROVIDER: "openai", OPENAI_API_KEY: "sk-test" });
    const u = await understand("عايز تذكرتين من الخرطوم لجدة بكم", { config });
    assert.equal(u.source, "model");
    assert.equal(u.model, "gpt-5-mini");
    assert.deepEqual([u.intent, u.slots.origin, u.slots.destination, u.slots.travelers], ["FLIGHT", "KRT", "JED", 2]);
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /\/chat\/completions$/);
    assert.equal(calls[0].headers.Authorization, "Bearer sk-test");
    assert.equal(calls[0].body.response_format.json_schema.strict, true);
    assert.ok(!JSON.stringify(calls[0].body).includes("249"), "no phone number sent");
    const usage = await readUsage();
    assert.equal(usage.dayCalls, 1);
    assert.ok(Math.abs(usage.dayUsd - costOf("gpt-5-mini", { input: 1000, output: 200 }, config)) < 1e-9);
    assert.ok(Math.abs(usage.dayUsd - (1000 * 0.25 + 200 * 2) / 1e6) < 1e-9);
  });

  test("the strong model only for hard messages", async () => {
    assert.equal(needsStrongModel(understandWithRules("عايز تذكرة لجدة"), "عايز تذكرة لجدة"), false);
    const long = "يا اخوي انا داير اسافر انا ومرتي والشفع بعد العيد بس ما متأكد من التاريخ ولو في رحلة رخيصة من البورت او الخرطوم لجدة او الرياض قول لي وكمان عايز اعرف عن العمرة والفيزا والفندق القريب من الحرم لانو امي معانا وهي كبيرة في السن وما بتقدر تمشي كتير";
    assert.equal(needsStrongModel(understandWithRules(long), long), true);
    const calls = [];
    setOpenAIFetch(fakeOpenAI(EXTRACTION, calls));
    const config = botConfig({ WHATSAPP_BOT_AI_PROVIDER: "openai", OPENAI_API_KEY: "sk-test" });
    const u = await understand(long, { config });
    assert.equal(u.model, "gpt-5");
    assert.equal(calls[0].body.model, "gpt-5");
  });

  test("a provider failure falls back to the rules", async () => {
    setOpenAIFetch(async () => new Response("{}", { status: 500 }));
    const config = botConfig({ WHATSAPP_BOT_AI_PROVIDER: "openai", OPENAI_API_KEY: "sk-test" });
    const u = await understand("عايز تذكرة من الخرطوم لجدة", { config });
    assert.equal(u.source, "rules-fallback");
    assert.equal(u.intent, "FLIGHT");
  });

  test("Anthropic wording through the same layer, guard still applied", async () => {
    setAnthropicClient({ messages: { create: async () => ({ stop_reason: "end_turn", usage: { input_tokens: 500, output_tokens: 100 }, content: [{ type: "text", text: JSON.stringify({ reply: "تم الحجز ✅\n💰 1,000 ج.س" }) }] }) } });
    const config = botConfig({ ANTHROPIC_API_KEY: "k" });
    const out = await phraseReply({ customerText: "بكم", draft: "💰 1,000 ج.س", config });
    assert.equal(out.source, "template-guard");
    assert.equal(out.reply, "💰 1,000 ج.س");
    assert.equal((await readUsage()).byModel["claude-haiku-5-5"].calls, 1);
  });

  test("caps: daily, monthly and per conversation; past them the rules answer", async () => {
    const config = botConfig({ ANTHROPIC_API_KEY: "k", WHATSAPP_BOT_AI_DAILY_BUDGET_USD: "0.5", WHATSAPP_BOT_AI_MONTHLY_BUDGET_USD: "5", WHATSAPP_BOT_AI_MAX_CALLS_PER_CONVERSATION_DAY: "3" });
    assert.deepEqual(await aiAllowed(config), { ok: true });
    assert.equal((await aiAllowed(config, { conversationCalls: 3 })).reason, "CONVERSATION_CAP");
    const now = new Date();
    const day = new Date(now.getTime() + 2 * 3600 * 1000).toISOString().slice(0, 10);
    await prisma.setting.create({ data: { key: USAGE_KEY, value: JSON.stringify({ day, month: day.slice(0, 7), dayUsd: 0.6, monthUsd: 0.6 }) } });
    assert.equal((await aiAllowed(config)).reason, "DAILY_BUDGET");
    await prisma.setting.update({ where: { key: USAGE_KEY }, data: { value: JSON.stringify({ day: "2000-01-01", month: day.slice(0, 7), dayUsd: 9, monthUsd: 6 }) } });
    assert.equal((await aiAllowed(config)).reason, "MONTHLY_BUDGET", "yesterday's spend no longer counts for the day, the month's does");
  });

  test("voice minutes are capped per day and priced", async () => {
    const config = botConfig({ WHATSAPP_BOT_STT: "openai", OPENAI_API_KEY: "sk-test", WHATSAPP_BOT_STT_DAILY_MINUTES: "2" });
    assert.equal(await sttAllowed(config, { minutes: 1 }), true);
    await recordStt(config, 1.5);
    assert.equal(await sttAllowed(config, { minutes: 1 }), false);
    const usage = await readUsage();
    assert.ok(Math.abs(usage.dayUsd - 1.5 * 0.0045) < 1e-9);
  });
});

describe("margins: a fixed amount or a percentage, per company, route and passenger type", async () => {
  const { applyMargin, resolveMarginRule } = await import("../src/modules/whatsapp-bot/fare-quote.js");
  test("fixed = 0% with the amount as minimum: exactly that amount, then rounding", () => {
    assert.equal(applyMargin(368_500, { marginPercent: 0, minMarginSdg: 50_000, roundToSdg: 1000 }).saleSdg, 419_000);
    assert.equal(applyMargin(368_500, { marginPercent: 10, minMarginSdg: 0, roundToSdg: 1000 }).saleSdg, 406_000);
    assert.equal(applyMargin(100_000, { marginPercent: 5, minMarginSdg: 20_000, roundToSdg: 1000 }).saleSdg, 120_000, "the minimum wins over a small percentage");
  });
  test("the most specific rule applies: route, then company, then passenger type, then general", () => {
    const rules = [
      { id: "general", service: "FLIGHT", marginPercent: 10, active: true },
      { id: "badr", service: "FLIGHT", airlineCode: "J4", marginPercent: 8, active: true },
      { id: "route", service: "FLIGHT", airlineCode: "J4", origin: "PZU", destination: "JED", marginPercent: 0, minMarginSdg: 40000, active: true },
      { id: "child", service: "FLIGHT", passengerType: "CHILD", marginPercent: 5, active: true },
    ];
    const pick = (q) => resolveMarginRule(rules, { service: "FLIGHT", ...q })?.id;
    assert.equal(pick({ airlineCode: "J4", origin: "PZU", destination: "JED", passengerType: "ADULT" }), "route");
    assert.equal(pick({ airlineCode: "J4", origin: "KRT", destination: "JED", passengerType: "ADULT" }), "badr");
    assert.equal(pick({ airlineCode: "3T", origin: "KRT", destination: "CAI", passengerType: "CHILD" }), "child");
    assert.equal(pick({ airlineCode: "3T", origin: "KRT", destination: "CAI", passengerType: "ADULT" }), "general");
  });
});
