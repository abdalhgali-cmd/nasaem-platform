// The support conversation's markup and small rules (screens/support.js),
// without the network or the DOM, so they are unit tested.
export const chatTime = (value) => new Date(value).toLocaleString("ar-EG-u-nu-latn", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** Which API the conversation goes through: the account, or the verified phone. */
export const supportBase = (channel) => `/${channel === "tracking" ? "tracking" : "customer"}/support/conversations`;

export function messageHtml(message, esc, { seen = false } = {}) {
  if (message.author === "SYSTEM") return `<li class="chat-system">${esc(message.body || "")}</li>`;
  const mine = message.author === "CUSTOMER";
  const file = message.file
    ? `<button type="button" class="link-btn chat-file" data-file="${esc(message.id)}" data-mime="${esc(message.file.mimeType)}">${message.kind === "VOICE" ? "رسالة صوتية: استماع" : `عرض ${esc(message.file.name || "الملف")}`}</button>`
    : "";
  return `<li class="chat-msg ${mine ? "chat-mine" : "chat-theirs"}" data-author="${esc(message.author)}">
    ${mine ? "" : `<small>${message.author === "BOT" ? "المساعد الآلي" : esc(message.staffName || "موظف الوكالة")}</small>`}
    ${file}${message.body ? `<p>${esc(message.body)}</p>` : ""}
    <time>${esc(chatTime(message.createdAt))}${mine && seen ? " · قرأها الموظف" : ""}</time>
  </li>`;
}

export function messagesHtml(chat, esc) {
  if (!chat.messages.length) return `<li class="chat-system">اكتب سؤالك. إن احتجت شخصًا فاكتب «موظف».</li>`;
  const last = [...chat.messages].reverse().find((m) => m.author === "CUSTOMER")?.id;
  return chat.messages.map((m) => messageHtml(m, esc, { seen: m.id === last && Boolean(chat.seenAt) && chat.seenAt >= m.createdAt })).join("");
}

export const withText = (chat) => (chat.withPerson ? `مع فريق ${chat.department}` : "المساعد الآلي «نسيم» · يرد على مدار الساعة");
export const showRating = (chat) => chat.canRate && (chat.status === "CLOSED" || chat.withPerson);

export function ratingHtml(chat, esc) {
  if (chat.rating) return `<p class="field-hint">تقييمك: ${esc(chat.rating)} من 5. شكرًا لك.</p>`;
  if (!showRating(chat)) return "";
  return `<div class="chat-rating" id="chatRating"><span>كيف كانت الخدمة؟</span><div role="group" aria-label="التقييم">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-rate="${n}" aria-label="${n} من 5">☆</button>`).join("")}</div></div>`;
}

/** «تسريع الطلب» on the request's page. */
export function expediteHtml(expedite, esc) {
  if (!expedite || (!expedite.available && !expedite.requestedAt)) return "";
  return `<div class="detail-block" id="expediteBlock">
    ${expedite.requestedAt ? `<p role="status"><b>${esc(expedite.text)}</b></p>` : `<button type="button" class="secondary" id="expediteBtn">تسريع الطلب (مجانًا)</button>`}
    <p class="field-hint">${esc(expedite.note)}</p>
  </div>`;
}

export function conversationRowHtml(c, esc) {
  return `<button type="button" class="list-item support-row" data-request-id="${esc(c.requestId || "")}">
    <div class="list-item-body"><strong>${esc(c.title)}</strong><p>${esc(c.withPerson ? `مع فريق ${c.department}` : "المساعد الآلي")}</p><small>${esc(chatTime(c.lastMessageAt))}</small></div>
    ${c.unread ? `<span class="status-pill">${esc(c.unread)} جديد</span>` : ""}
  </button>`;
}
