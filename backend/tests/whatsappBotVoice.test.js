// «نسيم» voice notes: WhatsApp audio → OpenAI gpt-transcribe → the same
// understanding and pricing as a typed message. OpenAI and Meta are fakes:
// no paid service is called. Checks the request OpenAI receives (model,
// Arabic language hint, Sudanese keywords, the key only on OpenAI's call),
// that the transcript is stored for staff, and that the service stays off
// unless WHATSAPP_BOT_STT=openai is set.
import "./env.js";
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import request from "supertest";
import app from "../src/app.js";
import prisma from "../src/config/database.js";
import { botIdle } from "../src/modules/whatsapp-bot/bot.service.js";
import { botConfig } from "../src/modules/whatsapp-bot/config.js";
import { setTransportFetch } from "../src/modules/whatsapp-bot/transport.js";
import { TEXT } from "../src/modules/whatsapp-bot/dialog.js";

const SECRET = "test-app-secret";
const CUSTOMER = "249911034372";
const OPENAI_KEY = "sk-test-openai-key-not-real";
const ENV = {
  WHATSAPP_BOT_ENABLED: "true",
  WHATSAPP_BOT_ALLOWED_NUMBERS: CUSTOMER,
  WHATSAPP_APP_SECRET: SECRET,
  WHATSAPP_BOT_VERIFY_TOKEN: "verify-me",
  WHATSAPP_BOT_API_TOKEN: "test-token",
  WHATSAPP_BOT_PHONE_NUMBER_ID: "PNID",
  WHATSAPP_BOT_DEBOUNCE_MS: "0",
  WHATSAPP_BOT_LLM: "false",
  WHATSAPP_BOT_STT: "openai",
  OPENAI_API_KEY: OPENAI_KEY,
};

const sent = [];
const sttCalls = [];
let transcript = "";
async function fake(url, options = {}) {
  const u = String(url);
  if (u.startsWith("https://api.openai.com/")) {
    const form = options.body;
    sttCalls.push({ url: u, auth: options.headers?.Authorization, model: form.get("model"), languages: form.getAll("languages[]"), keywords: form.getAll("keywords[]"), language: form.get("language"), prompt: form.get("prompt"), file: form.get("file") });
    return new Response(JSON.stringify({ text: transcript, languages: [{ code: "ar" }] }), { status: 200 });
  }
  if (u.includes("/media-1")) return new Response(JSON.stringify({ url: "https://lookaside.example/voice-1", mime_type: "audio/ogg; codecs=opus", file_size: 2048 }), { status: 200 });
  if (u === "https://lookaside.example/voice-1") {
    assert.ok(!String(options.headers?.Authorization || "").includes(OPENAI_KEY), "the OpenAI key never goes to Meta");
    return new Response(new Uint8Array(2048), { status: 200 });
  }
  if (!options.body) return new Response("{}", { status: 404 });
  const body = JSON.parse(options.body);
  if (body.status === "read") return new Response("{}", { status: 200 });
  sent.push(body.text?.body);
  return new Response(JSON.stringify({ messages: [{ id: `wamid.out.${sent.length}.${crypto.randomUUID()}` }] }), { status: 200 });
}

let seq = 0;
async function voice() {
  const message = { from: CUSTOMER, id: `wamid.voice.${Date.now()}.${seq += 1}`, timestamp: String(Math.floor(Date.now() / 1000)), type: "audio", audio: { id: "media-1", mime_type: "audio/ogg; codecs=opus", voice: true } };
  const raw = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "PNID" }, contacts: [{ wa_id: CUSTOMER, profile: { name: "عميل" } }], messages: [message] } }] }] });
  const sig = `sha256=${crypto.createHmac("sha256", SECRET).update(raw).digest("hex")}`;
  const res = await request(app).post("/api/whatsapp-bot/webhook").set("Content-Type", "application/json").set("X-Hub-Signature-256", sig).send(raw);
  assert.equal(res.status, 200);
  await botIdle();
  return sent.at(-1) || null;
}
const conversation = () => prisma.waConversation.findUnique({ where: { waId: CUSTOMER }, include: { messages: { orderBy: { createdAt: "asc" } } } });

describe("«نسيم» voice notes through OpenAI gpt-transcribe", () => {
  const saved = {};
  before(async () => {
    for (const [k, v] of Object.entries(ENV)) { saved[k] = process.env[k]; process.env[k] = v; }
    for (const k of ["WHATSAPP_BOT_STT_URL", "WHATSAPP_BOT_STT_KEY", "WHATSAPP_BOT_STT_MODEL"]) { saved[k] = process.env[k]; delete process.env[k]; }
    setTransportFetch(fake);
    await prisma.featureFlag.upsert({ where: { key: "WHATSAPP_BOT" }, update: { enabled: true }, create: { key: "WHATSAPP_BOT", enabled: true } });
  });
  beforeEach(async () => {
    sent.length = 0;
    sttCalls.length = 0;
    await prisma.waConversation.deleteMany({});
  });
  after(async () => {
    await prisma.waConversation.deleteMany({});
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    setTransportFetch(null);
  });

  test("off unless chosen: no OpenAI settings without WHATSAPP_BOT_STT=openai; the default model is gpt-transcribe", () => {
    const off = botConfig({ OPENAI_API_KEY: OPENAI_KEY });
    assert.equal(off.sttUrl, "");
    assert.equal(off.sttModel, "gpt-transcribe");
    const on = botConfig({ WHATSAPP_BOT_STT: "openai", OPENAI_API_KEY: OPENAI_KEY });
    assert.equal(on.sttUrl, "https://api.openai.com/v1/audio/transcriptions");
    assert.equal(on.sttKey, OPENAI_KEY);
    assert.equal(botConfig({ WHATSAPP_BOT_STT: "openai", OPENAI_API_KEY: "PASTE_KEY_HERE" }).sttKey, "", "a placeholder is not a key");
  });

  test("a Sudanese voice note is transcribed and answered like a typed message; staff see the transcript", async () => {
    transcript = "السلام عليكم داير تكت من البورت لجدة بكرة لي نفرين";
    const reply = await voice();
    assert.equal(sttCalls.length, 1);
    const call = sttCalls[0];
    assert.equal(call.auth, `Bearer ${OPENAI_KEY}`);
    assert.equal(call.model, "gpt-transcribe");
    assert.deepEqual(call.languages, ["ar"]);
    assert.equal(call.language, null, "gpt-transcribe gets languages[], not language");
    for (const word of ["تاركو", "بدر", "البورت", "شافع"]) assert.ok(call.keywords.includes(word), word);
    assert.match(call.prompt, /السودانية/);
    assert.equal(call.file.name, "voice.ogg");
    assert.match(reply, /وعليكم السلام/);
    const c = await conversation();
    assert.deepEqual([c.slots.origin, c.slots.destination, c.slots.adults], ["PZU", "JED", 2]);
    assert.ok(c.slots.date, "«بكرة» understood from speech");
    assert.equal(c.messages.find((m) => m.kind === "AUDIO").transcript, transcript);
    for (const m of sent) assert.ok(!m.includes(OPENAI_KEY));
  });

  test("an empty transcript: the customer is asked to type, staff flagged", async () => {
    transcript = "";
    const reply = await voice();
    assert.equal(reply, TEXT.voiceNoTranscript);
    assert.equal((await conversation()).needsAttention, true);
  });
});
