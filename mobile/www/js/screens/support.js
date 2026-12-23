// The conversation with the agency inside the app: text, voice and files, in
// general or about one request (backend support-chat). The assistant answers
// first and a person when needed. WhatsApp stays a separate conversation.
import { api, apiUpload, getToken } from "../api.js";
import { CONFIG } from "../config.js";
import { esc, errorState, skeletonList, toast } from "../ui.js";
import { icon } from "../icons.js";
import { go } from "../router.js";
import { isAccountUnlocked } from "../auth.js";
import * as tracking from "../tracking.js";
import { conversationRowHtml, messagesHtml, ratingHtml, supportBase, withText } from "../support-view.js";
import { validateFile } from "../intake-core.js";
import { openFile } from "../open-file.js";

const POLL_MS = 6000;

// The account when it is open, else the phone verified on this device.
async function channelOf(params) {
  if (params.source === "tracking") return "tracking";
  if (isAccountUnlocked()) return "account";
  return (await tracking.hasTrackingSession()) ? "tracking" : null;
}
const headersOf = async (channel) => (channel === "tracking" ? tracking.trackingHeaders() : undefined);
const call = async (channel, path, options = {}) => (await api(`${supportBase(channel)}${path}`, { ...options, ...(channel === "tracking" ? { headers: await headersOf(channel) } : {}) })).data;

export async function renderSupportScreen({ bodyEl, params = {} }) {
  const channel = await channelOf(params);
  if (!channel) {
    bodyEl.innerHTML = `
      <section class="guest-card">
        <div class="guest-card-icon">${icon("chat", { size: 28 })}</div>
        <h2>محادثة مع الوكالة</h2>
        <p>أكّد رقم هاتفك أو سجّل الدخول حتى نحفظ محادثتك ونرد عليك فيها.</p>
        <button class="primary" id="supportPhoneBtn">تأكيد رقم الهاتف</button>
        <button class="secondary" id="supportLoginBtn">تسجيل الدخول</button>
      </section>`;
    bodyEl.querySelector("#supportPhoneBtn").addEventListener("click", () => go("guestTracking", {}, { title: "تتبع برقم الهاتف", tab: "requests" }));
    bodyEl.querySelector("#supportLoginBtn").addEventListener("click", () => go("login", {}, { title: "تسجيل الدخول", tab: "account" }));
    return;
  }
  if (!("requestId" in params)) return renderList(bodyEl, channel);
  return renderThread(bodyEl, channel, params.requestId || null);
}

async function renderList(bodyEl, channel) {
  bodyEl.innerHTML = `<button class="primary" id="newSupportBtn">${icon("chat", { size: 18 })}<span>محادثة عامة</span></button><div class="list" id="supportList">${skeletonList(2)}</div>`;
  const open = (requestId) => go("support", { requestId, source: channel }, { title: "المحادثة", tab: "account" });
  bodyEl.querySelector("#newSupportBtn").addEventListener("click", () => open(null));
  const list = bodyEl.querySelector("#supportList");
  const load = async () => {
    try {
      const rows = await call(channel, "");
      list.innerHTML = rows.length ? rows.map((c) => conversationRowHtml(c, esc)).join("") : `<p class="field-hint">لا محادثات بعد. اسأل عن أي خدمة، أو افتح محادثة من صفحة طلبك.</p>`;
      list.querySelectorAll(".support-row").forEach((row) => row.addEventListener("click", () => open(row.dataset.requestId || null)));
    } catch (error) {
      list.innerHTML = errorState(error.message, { onRetry: load, title: "تعذر تحميل المحادثات" });
    }
  };
  await load();
}

async function renderThread(bodyEl, channel, requestId) {
  let chat;
  try {
    chat = await call(channel, "", { method: "POST", body: JSON.stringify({ requestId }) });
  } catch (error) {
    bodyEl.innerHTML = errorState(error.message, { onRetry: () => renderThread(bodyEl, channel, requestId), title: "تعذر فتح المحادثة" });
    return;
  }
  bodyEl.innerHTML = `
    <section class="chat" id="supportThread">
      <header><strong>${esc(chat.title)}</strong><small id="chatWith"></small></header>
      <ol id="chatMessages" aria-live="polite"></ol>
      <div id="chatRatingBox"></div>
      <form id="chatForm">
        <input type="file" id="chatFile" accept="image/jpeg,image/png,image/webp,application/pdf" hidden>
        <button type="button" class="icon-btn" id="chatAttachBtn" aria-label="إرفاق صورة أو PDF">${icon("document", { size: 20 })}</button>
        <button type="button" class="icon-btn" id="chatVoiceBtn" aria-label="تسجيل رسالة صوتية">🎙</button>
        <textarea id="chatText" rows="1" maxlength="4000" aria-label="رسالتك" placeholder="اكتب رسالتك"></textarea>
        <button type="submit" class="primary" id="chatSendBtn">إرسال</button>
      </form>
      <p class="field-error" id="chatError" role="alert"></p>
    </section>`;
  const $ = (id) => bodyEl.querySelector(`#${id}`);
  const list = $("chatMessages");
  let shown = "";
  function draw() {
    const signature = JSON.stringify([chat.messages.length, chat.seenAt, chat.withPerson, chat.canRate, chat.rating]);
    if (signature === shown) return;
    shown = signature;
    $("chatWith").textContent = withText(chat);
    list.innerHTML = messagesHtml(chat, esc);
    list.scrollTop = list.scrollHeight;
    $("chatRatingBox").innerHTML = ratingHtml(chat, esc);
  }
  draw();
  const timer = setInterval(async () => {
    if (!list.isConnected) return clearInterval(timer);
    if (document.hidden || sending) return undefined;
    try { chat = await call(channel, `/${chat.id}`); draw(); } catch { /* the next round */ }
    return undefined;
  }, POLL_MS);

  let sending = false;
  // Kept until the message is stored: sending again after a lost connection
  // never writes it twice.
  let pending = null;
  async function send(body, file = null) {
    if (sending || (!body.trim() && !file)) return;
    sending = true;
    $("chatSendBtn").disabled = true;
    $("chatError").textContent = "";
    const signature = `${body}|${file ? `${file.name}:${file.size}:${file.lastModified}` : ""}`;
    if (pending?.signature !== signature) pending = { signature, key: crypto.randomUUID() };
    const form = new FormData();
    if (body.trim()) form.set("body", body.trim());
    form.set("clientKey", pending.key);
    if (file) form.set("file", file, file.name);
    try {
      chat = (await apiUpload(`${supportBase(channel)}/${chat.id}/messages`, form, null, await headersOf(channel))).data;
      pending = null;
      if (!file && $("chatText").value === body) $("chatText").value = ""; // typed meanwhile: kept
      if (list.isConnected) draw();
    } catch (error) {
      if (list.isConnected) $("chatError").textContent = error.offline ? "لا يوجد اتصال. أعد الإرسال عند عودته؛ لن تتكرر الرسالة." : error.message;
    } finally {
      sending = false;
      if (list.isConnected) $("chatSendBtn").disabled = false;
    }
  }
  $("chatForm").addEventListener("submit", (event) => { event.preventDefault(); send($("chatText").value); });
  $("chatAttachBtn").addEventListener("click", () => $("chatFile").click());
  $("chatFile").addEventListener("change", (event) => {
    const [file] = event.target.files;
    event.target.value = "";
    if (!file) return;
    const problem = validateFile(file);
    if (problem) $("chatError").textContent = problem;
    else send("", file);
  });
  bindVoice($("chatVoiceBtn"), $("chatError"), (file) => send("", file));

  list.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-file]");
    if (!button || button.disabled) return;
    button.disabled = true;
    try {
      const file = await readFile(channel, `/${chat.id}/files/${button.dataset.file}`);
      const url = URL.createObjectURL(file);
      if (button.dataset.mime.startsWith("audio/")) button.outerHTML = `<audio controls autoplay src="${url}"></audio>`;
      else if (button.dataset.mime.startsWith("image/")) button.outerHTML = `<img src="${url}" alt="صورة مرفقة">`;
      else { await openFile(file, "مرفق المحادثة"); button.disabled = false; }
    } catch (error) {
      toast(error.message, { tone: "error" });
      button.disabled = false;
    }
  });
  $("chatRatingBox").addEventListener("click", async (event) => {
    const rating = Number(event.target.closest("[data-rate]")?.dataset.rate);
    if (!rating) return;
    try {
      await call(channel, `/${chat.id}/rating`, { method: "POST", body: JSON.stringify({ rating }) });
      chat = { ...chat, rating, canRate: false };
      draw();
    } catch (error) {
      toast(error.message, { tone: "error" });
    }
  });
}

// Private files: read with the customer's own session, never a public address.
async function readFile(channel, path) {
  if (channel === "tracking") return tracking.fetchTrackedFile(`${supportBase(channel)}${path}`);
  const token = getToken();
  const response = await fetch(`${CONFIG.apiBaseUrl}${supportBase(channel)}${path}`, { credentials: "include", headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!response.ok) throw new Error("تعذر فتح الملف");
  return response.blob();
}

function bindVoice(button, errorEl, onRecorded) {
  if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) { button.hidden = true; return; }
  let recorder = null;
  button.addEventListener("click", async () => {
    if (recorder) return recorder.stop();
    errorEl.textContent = "";
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks = [];
      recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const type = (recorder.mimeType || "audio/webm").split(";")[0];
        recorder = null;
        button.classList.remove("is-recording");
        button.setAttribute("aria-label", "تسجيل رسالة صوتية");
        if (button.isConnected && chunks.length) onRecorded(new File(chunks, `voice.${type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm"}`, { type }));
      };
      recorder.start();
      button.classList.add("is-recording");
      button.setAttribute("aria-label", "إيقاف التسجيل وإرساله");
    } catch {
      recorder = null;
      errorEl.textContent = "لم نتمكن من استخدام الميكروفون. اسمح به من إعدادات الهاتف أو اكتب رسالتك.";
    }
    return undefined;
  });
}
