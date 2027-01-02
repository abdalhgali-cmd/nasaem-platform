// Images stay in the private WhatsApp inbox until a reviewer chooses a traveler.
export function inboundImage(m) {
  const image = m.type === "image" ? m.image : m.type === "document" ? m.document : null;
  if (!image?.id || (m.type === "document" && !/^image\/(jpeg|png)$/i.test(image.mime_type || ""))) return null;
  return { kind: "IMAGE", body: null, mediaId: image.id };
}

export function imageTurn(pending, slots) {
  if (!pending.some(m => m.kind === "IMAGE")) return null;
  return { intent: "IMAGE_REVIEW", handoff: "IMAGE_REVIEW", slots: slots || {},
    reply: "استلمنا رسالتك وحوّلنا الصورة للمراجعة. لو عندك أكتر من طلب، أرسل رقم الطلب المقصود. الاستلام ما بيعني تأكيد الحجز أو الدفع." };
}

export function requestScope(user, conversation) {
  if (!conversation?.waId || user.organizationId !== "org_nasaem_default") return null;
  const manager = ["ADMIN", "SUPER_ADMIN"].includes(user.role);
  if (!manager && (user.role !== "EMPLOYEE" || !user.id || conversation.assignedUserId !== user.id || conversation.mode !== "HUMAN")) return null;
  return { phoneNormalized: conversation.waId, organizationId: user.organizationId, closedAt: null,
    ...(manager ? {} : { assignedUserId: user.id }) };
}

export function canLink(meta) {
  return Boolean(meta && !meta.simulated && !meta.linkedDocument && !meta.linkedIntake);
}
