// WhatsApp Cloud API calls for «نسيم»: a free-form session text reply (only
// valid inside Meta's 24-hour customer-service window, which every bot reply
// is, since it answers a message just received), media download for voice
// notes, and read receipts. Never logs message text or tokens.
import { botConfig } from "./config.js";

let fetchImpl = (...args) => fetch(...args);
// For tests: replace the network.
export function setTransportFetch(fake) {
  fetchImpl = fake || ((...args) => fetch(...args));
}

function graphUrl(config, path) {
  return `${config.graphBaseUrl}/${config.graphVersion}/${path}`;
}

// Resolves { ok: true, providerMessageId } or { ok: false, retryable, error }.
export async function sendText(to, body, config = botConfig()) {
  if (!config.token || !config.phoneNumberId) return { ok: false, retryable: false, error: "NOT_CONFIGURED" };
  try {
    const response = await fetchImpl(graphUrl(config, `${config.phoneNumberId}/messages`), {
      method: "POST",
      headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to, type: "text", text: { preview_url: false, body: String(body).slice(0, 4096) } }),
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) {
      // 4xx other than 429 will not succeed on retry (bad number, window
      // closed, token revoked); 429/5xx and network errors will.
      const retryable = response.status === 429 || response.status >= 500;
      const detail = await response.json().catch(() => ({}));
      const code = detail?.error?.code ? ` code ${detail.error.code}` : "";
      return { ok: false, retryable, error: `HTTP ${response.status}${code}` };
    }
    const json = await response.json().catch(() => ({}));
    return { ok: true, providerMessageId: json?.messages?.[0]?.id || null };
  } catch (error) {
    return { ok: false, retryable: true, error: error?.name === "TimeoutError" ? "TIMEOUT" : "NETWORK" };
  }
}

// Whether Meta accepts the token for the configured phone number (a read of
// the number's own record). Resolves { ok, status } or { ok:false, error }.
export async function checkSendingAccess(config = botConfig()) {
  if (!config.token || !config.phoneNumberId) return { ok: false, error: "NOT_CONFIGURED" };
  try {
    const response = await fetchImpl(graphUrl(config, `${config.phoneNumberId}?fields=id`), {
      headers: { Authorization: `Bearer ${config.token}` },
      signal: AbortSignal.timeout(15000),
    });
    return { ok: response.ok, status: response.status };
  } catch (error) {
    return { ok: false, error: error?.name === "TimeoutError" ? "TIMEOUT" : "NETWORK" };
  }
}

export async function markRead(waMessageId, config = botConfig()) {
  if (!config.token || !config.phoneNumberId || !waMessageId) return;
  await fetchImpl(graphUrl(config, `${config.phoneNumberId}/messages`), {
    method: "POST",
    headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", status: "read", message_id: waMessageId }),
    signal: AbortSignal.timeout(10000),
  }).catch(() => {});
}

const MAX_AUDIO_BYTES = 16 * 1024 * 1024;

// Voice note bytes: two calls (media URL, then the file, both with the token).
export async function downloadMedia(mediaId, config = botConfig()) {
  if (!config.token) throw new Error("NOT_CONFIGURED");
  const meta = await fetchImpl(graphUrl(config, encodeURIComponent(mediaId)), {
    headers: { Authorization: `Bearer ${config.token}` },
    signal: AbortSignal.timeout(15000),
  });
  if (!meta.ok) throw new Error(`media meta HTTP ${meta.status}`);
  const info = await meta.json();
  if (!info?.url) throw new Error("media url missing");
  if (Number(info.file_size) > MAX_AUDIO_BYTES) throw new Error("media too large");
  const file = await fetchImpl(info.url, { headers: { Authorization: `Bearer ${config.token}` }, signal: AbortSignal.timeout(30000) });
  if (!file.ok) throw new Error(`media HTTP ${file.status}`);
  const bytes = Buffer.from(await file.arrayBuffer());
  if (bytes.length > MAX_AUDIO_BYTES) throw new Error("media too large");
  return { bytes, mimeType: info.mime_type || "audio/ogg" };
}

// Speech to text through an OpenAI-compatible /audio/transcriptions endpoint.
// The audio is sent only to that configured provider and is not stored.
export const STT_PROMPT = "محادثة بالعامية السودانية مع وكالة سفر: عايز تذكرة، داير أسافر، بكرة، بعد بكرة، نفرين، شافع، رضيع، ذهاب وعودة، تاركو، بدر، الخرطوم، بورتسودان، كسلا، دنقلا، عطبرة، الأبيض، جدة، الرياض، المدينة، الدمام، القاهرة، أسوان، دبي، الشارقة، مسقط، الدوحة، عمرة، تأشيرة، موافقة أمنية، بكم السعر.";

// Names a customer says that a general model often mishears.
export const STT_KEYWORDS = ["تاركو", "بدر", "بورتسودان", "البورت", "الخرطوم", "كسلا", "دنقلا", "عطبرة", "الأبيض", "مروي", "جدة", "الرياض", "الدمام", "المدينة المنورة", "القاهرة", "أسوان", "دبي", "مسقط", "عمرة", "تأشيرة", "موافقة أمنية", "نفرين", "شافع", "رضيع"];

export async function transcribe({ bytes, mimeType }, config = botConfig()) {
  if (!config.sttUrl) return null;
  const form = new FormData();
  const ext = mimeType.includes("mpeg") ? "mp3" : mimeType.includes("mp4") ? "m4a" : "ogg";
  form.append("file", new Blob([bytes], { type: mimeType.split(";")[0] }), `voice.${ext}`);
  form.append("model", config.sttModel);
  // Vocabulary hint (OpenAI-compatible «prompt»): Sudanese dialect and the
  // places «نسيم» sells, so names like «البورت» or «دنقلا» come out right.
  form.append("prompt", config.sttPrompt || STT_PROMPT);
  if (/^gpt-transcribe/.test(config.sttModel)) {
    // gpt-transcribe takes language hints and literal keywords (OpenAI
    // speech-to-text guide); Whisper-compatible servers take «language».
    form.append("languages[]", "ar");
    for (const word of STT_KEYWORDS) form.append("keywords[]", word);
  } else {
    form.append("language", "ar");
  }
  const response = await fetchImpl(config.sttUrl, {
    method: "POST",
    headers: config.sttKey ? { Authorization: `Bearer ${config.sttKey}` } : {},
    body: form,
    signal: AbortSignal.timeout(60000),
  });
  if (!response.ok) throw new Error(`stt HTTP ${response.status}`);
  const json = await response.json();
  const text = String(json?.text || "").trim();
  return text || null;
}
