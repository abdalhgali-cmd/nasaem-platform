// QA only: where a phone code is delivered while WhatsApp is not approved, so
// synthetic customers can finish their journey (owner request 2026-12-23).
// Verification itself is untouched: the code is the usual random one, with
// the usual expiry, attempts and single use. It is never in an API answer to
// the customer or in a log; an administrator reads it in the control centre.
//
// Works only when ALL hold: the server is attested as staging
// (staging-ops/staging-guard.js), QA_OTP_INBOX is "true", WhatsApp cannot
// carry the code, and the phone is one of the reserved test numbers. A server
// that is not staging refuses to start with QA_OTP_INBOX set.
import prisma from "../../config/database.js";
import { isStagingServer } from "../staging-ops/staging-guard.js";

// +249 900 00 xxxx (0900 00 xxxx).
const TEST_PHONE = /^24990000\d{4}$/;
const wanted = (env = process.env) => String(env.QA_OTP_INBOX || "").trim().toLowerCase() === "true";

export const qaOtpEnabled = () => wanted() && isStagingServer();
export const isQaTestPhone = (phone) => TEST_PHONE.test(String(phone || ""));
const masked = (phone) => `${phone.slice(0, 5)}…${phone.slice(-2)}`;

/** Called before the server listens: a wrong environment never serves. */
export function assertQaOtpAllowed(env = process.env) {
  if (String(env.QA_OTP_INBOX || "").trim() && !isStagingServer(env)) {
    throw new Error("QA_OTP_INBOX is set on a server that is not attested as staging; refusing to start. Remove the variable.");
  }
}

/** Audit without the code: which record, which (masked) phone, what happened. */
export async function auditQaCode(event, record, userId = null) {
  if (!qaOtpEnabled() || !isQaTestPhone(record.phone)) return;
  await prisma.activityLog.create({ data: { userId, action: `QA_OTP_${event}`, entity: "ContactRequestLoginCode", entityId: record.id, organizationId: "org_nasaem_default", newValue: { phone: masked(record.phone) } } });
}

/** The live codes of the test numbers, newest first. Each view is recorded. */
export async function qaOtpInbox(userId, now = new Date()) {
  const rows = await prisma.contactRequestLoginCode.findMany({
    where: { phone: { startsWith: "24990000" }, consumedAt: null, expiresAt: { gt: now } },
    orderBy: { createdAt: "desc" }, take: 20,
  });
  const live = rows.filter((row) => isQaTestPhone(row.phone));
  for (const row of live) await auditQaCode("VIEWED", row, userId);
  return live.map(({ id, phone, code, expiresAt }) => ({ id, phone: `+${phone}`, code, expiresAt }));
}
