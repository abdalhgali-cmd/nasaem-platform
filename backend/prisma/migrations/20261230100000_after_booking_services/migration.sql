-- Services after booking sit beside a ticket change. One open change or
-- cancellation per request, as before, and one open request of each service.
-- Only the rule changes; no row is touched, and older code keeps working.
CREATE UNIQUE INDEX "TicketCase_one_open_change_key" ON "TicketCase"("contactRequestId") WHERE "status" IN ('REQUESTED', 'QUOTED', 'ACCEPTED', 'READY', 'REFUND_DUE') AND "kind" IN ('MODIFY', 'CANCEL');
CREATE UNIQUE INDEX "TicketCase_one_open_kind_key" ON "TicketCase"("contactRequestId", "kind") WHERE "status" IN ('REQUESTED', 'QUOTED', 'ACCEPTED', 'READY', 'REFUND_DUE');
DROP INDEX "TicketCase_one_open_key";
