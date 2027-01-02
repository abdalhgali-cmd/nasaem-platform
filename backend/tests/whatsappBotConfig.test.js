import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { botConfig, isPlaceholder, secretsReport } from "../src/modules/whatsapp-bot/config.js";
import { botSelfCheck } from "../src/modules/whatsapp-bot/bot.service.js";
import { setTransportFetch } from "../src/modules/whatsapp-bot/transport.js";

// Secret variables: placeholders never become secrets, and the startup
// self-check reports state without ever containing a value.
const SECRET = "0123456789abcdef0123456789abcdef";
const TOKEN = "EAAG-real-looking-token-value";

describe("«نسيم» secret variables", () => {
  test("a placeholder left in a secret variable is treated as unset", () => {
    assert.equal(isPlaceholder("PASTE_APP_SECRET_HERE"), true);
    assert.equal(isPlaceholder(SECRET), false);
    const config = botConfig({ WHATSAPP_APP_SECRET: "PASTE_APP_SECRET_HERE", WHATSAPP_BOT_API_TOKEN: "PASTE_NASEEM_BOT_TOKEN_HERE", WHATSAPP_API_TOKEN: TOKEN });
    assert.equal(config.appSecret, "", "a known string must never sign webhooks");
    assert.equal(config.token, "", "the bot token placeholder does not fall back to another token");
  });

  test("the report names missing and placeholder variables and checks the App Secret format", () => {
    assert.deepEqual(secretsReport({ WHATSAPP_APP_SECRET: "PASTE_APP_SECRET_HERE" }), {
      missing: ["WHATSAPP_BOT_API_TOKEN", "WHATSAPP_BOT_VERIFY_TOKEN"],
      placeholder: ["WHATSAPP_APP_SECRET"],
      appSecretFormatOk: false,
    });
    assert.deepEqual(secretsReport({ WHATSAPP_APP_SECRET: SECRET, WHATSAPP_BOT_API_TOKEN: TOKEN, WHATSAPP_BOT_VERIFY_TOKEN: "v" }), { missing: [], placeholder: [], appSecretFormatOk: true });
  });

  test("self-check asks Meta about the phone number and never echoes a secret", async () => {
    const env = { WHATSAPP_BOT_ENABLED: "true", WHATSAPP_BOT_PHONE_NUMBER_ID: "1517483678111065", WHATSAPP_BOT_ALLOWED_NUMBERS: "249911034372", WHATSAPP_APP_SECRET: SECRET, WHATSAPP_BOT_API_TOKEN: TOKEN, WHATSAPP_BOT_VERIFY_TOKEN: "verify-value" };
    const calls = [];
    setTransportFetch(async (url, init) => { calls.push({ url, auth: init.headers.Authorization }); return new Response("{}", { status: 401 }); });
    try {
      const report = await botSelfCheck(botConfig(env), env);
      assert.equal(report.graphAccess, "HTTP 401");
      assert.equal(report.appSecretFormatOk, true);
      assert.equal(report.allowListCount, 1);
      assert.match(calls[0].url, /\/1517483678111065\?fields=id$/);
      assert.equal(calls[0].auth, `Bearer ${TOKEN}`);
      const text = JSON.stringify(report);
      for (const value of [SECRET, TOKEN, "verify-value"]) assert.equal(text.includes(value), false);
    } finally {
      setTransportFetch(null);
    }
  });
});
