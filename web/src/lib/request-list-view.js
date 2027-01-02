export function requestListState(request = {}) {
  const progress = request.progress || {};
  return {
    status: progress.label || request.statusLabel || request.nextAction || "بانتظار التحديث",
    nextAction: request.nextAction || progress.currentStep?.status || "لا يوجد إجراء مطلوب منك الآن.",
    updatedAt: request.latestUpdateAt || request.updatedAt || request.createdAt || null,
  };
}

export function formatRequestUpdatedAt(value, locale = "ar-SD") {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

// Whose turn it is, from the server's own list of what the customer has to do
// (nextActions) and what it allows now (allowedActions). Nothing is guessed:
// without an action from the server, the request waits on the agency.
const WAITING_CODES = new Set(["AWAIT_DOCUMENT_REVIEW"]);
export const NO_ACTION_NOW = "لا يلزمك إجراء الآن";
export function requestTurn(request = {}) {
  const progress = request.progress || {};
  if (request.status === "CLOSED") return { kind: "done", title: progress.label || request.statusLabel || "مكتمل", actions: [] };
  const actions = (request.nextActions || []).filter((action) => action?.label && !WAITING_CODES.has(action.code));
  const allowed = request.allowedActions || [];
  if (allowed.includes("SAVE_TRAVEL_PLAN") && progress.currentStep?.key === "TRAVEL_PLAN") actions.push({ code: "SAVE_TRAVEL_PLAN", label: "أضف تاريخ السفر أو الحجز ليبدأ التعميم", reason: null });
  if (actions.length) return { kind: "action", title: actions[0].label, reason: actions[0].reason || "", more: actions.length - 1, actions };
  if (progress.stage === "DELIVERED" || (request.deliverables || []).length) return { kind: "ready", title: progress.stage === "DELIVERED" ? "ملفاتك جاهزة للتحميل" : "وصل جزء من ملفاتك", actions: [] };
  return { kind: "waiting", title: NO_ACTION_NOW, detail: progress.label || request.statusLabel || "", actions: [] };
}
export const REQUEST_GROUPS = Object.freeze([
  { key: "action", title: "مطلوب منك" },
  { key: "progress", title: "قيد الإجراء" },
  { key: "done", title: "مكتملة" },
]);
export function groupRequests(requests = []) {
  const groups = { action: [], progress: [], done: [] };
  for (const request of requests) {
    const { kind } = requestTurn(request);
    groups[kind === "action" ? "action" : kind === "done" ? "done" : "progress"].push(request);
  }
  return groups;
}
