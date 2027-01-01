// Dashboard only. Report missing recorded progress, never infer staff inactivity.
const assignments = ["CONTACT_REQUEST_ASSIGNED", "CONTACT_REQUEST_AUTO_ASSIGNED", "CONTACT_REQUEST_UNASSIGNED"];
const progress = [
  "CONTACT_REQUEST_STATUS_CHANGED", "CONTACT_REQUEST_EXECUTION_STARTED",
  "CONTACT_REQUEST_INVOICE_SET", "CONTACT_REQUEST_OFFER_ADDED",
  "CONTACT_REQUEST_PAYMENT_CONFIRMED", "CONTACT_REQUEST_PAYMENT_REJECTED",
  "EGYPT_TICKET_ATTACHED", "EGYPT_TRAVEL_DATE_CHANGED", "EGYPT_FLIGHT_DETAILS_VERIFIED",
];

export async function flagPendingFollowups(db, organizationId, rows, role) {
  if (!["ADMIN", "SUPER_ADMIN"].includes(role) || !organizationId) return;
  const pending = new Map(rows.filter(r =>
    r.assignedUser?.id && r.status !== "CLOSED" && r.approvalIssued === false &&
    r.travelDate && [0, 1].includes(r.daysUntil) && r.pastDue && r.dueAt
  ).map(r => [r.id, r]));
  if (!pending.size) return;
  const events = await db.activityLog.findMany({
    where: { organizationId, entity: "ContactRequest", entityId: { in: [...pending.keys()] },
      action: { in: [...assignments, ...progress] } },
    select: { entityId: true, action: true, userId: true, createdAt: true, newValue: true, oldValue: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  // Walk back only to the latest real change of owner. A repeat save isn't a handoff.
  for (const event of events) {
    const row = pending.get(event.entityId);
    if (!row) continue;
    const owner = row.assignedUser.id;
    if (assignments.includes(event.action)) {
      if (event.action === "CONTACT_REQUEST_ASSIGNED" && event.oldValue?.assignedUserId === owner &&
          event.newValue?.assignedUserId === owner) continue;
      pending.delete(row.id);
      if (event.action !== "CONTACT_REQUEST_UNASSIGNED" && event.newValue?.assignedUserId === owner &&
          event.createdAt < new Date(row.dueAt)) row.followupReview = true;
    } else if (event.userId === owner && progress.includes(event.action)) {
      pending.delete(row.id);
    }
  }
}
