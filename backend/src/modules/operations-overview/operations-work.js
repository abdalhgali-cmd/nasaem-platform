// The periodic work of the service desk: waiting requests and conversations are
// offered to whoever became available, passed expedites end, and old closed
// conversations are deleted as the organization set. Each part stands alone.
import { closePassedExpedites } from "../request-expedite/request-expedite.service.js";
import { readPendingReceipts } from "../payment-settlement/receipt-reading.js";
import { assignWaitingRequests } from "../staff-departments/auto-assign.js";
import { applyRetention, distributeWaiting } from "../support-chat/support-chat.service.js";

export async function operationsWork({ now = new Date() } = {}) {
  const part = (name, work) => work().catch((error) => { console.error(`[service-operations] ${name} failed`, error?.message); return 0; });
  return {
    // First, so the waiting requests are ordered by their current priority.
    expedites: await part("expedites", () => closePassedExpedites({ now })),
    assigned: await part("assignment", async () => (await assignWaitingRequests({ now })).assigned),
    conversations: await part("conversations", () => distributeWaiting({ now })),
    receiptsRead: await part("receipt reading", () => readPendingReceipts({ now })),
    deleted: await part("retention", () => applyRetention({ now })),
  };
}
