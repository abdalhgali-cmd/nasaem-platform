// Where a flight request stands and why its payment is closed. Pure, and free
// of imports: the workflow policy reads it for every request.
const CATEGORIES = new Set(["flight", "flights"]);
export const isFlightRequest = (request) => !request?.visaType && !request?.visaTypeId && CATEGORIES.has(String(request?.serviceRef?.category || "").toLowerCase());
const PAID_STAGE = new Set(["UNDER_REVIEW", "CONFIRMED"]);

/** Reserved, and the airline still holds it. */
export const reservationHolds = (reservation, now = new Date()) => reservation?.status === "RESERVED" && (!reservation.deadline || new Date(reservation.deadline) > now);

/**
 * Payment stays closed until the reservation, its price and its seats are
 * confirmed, and closes again at the airline's deadline. A receipt sent in
 * time is still reviewed. → { code, message } or null.
 */
export function flightPaymentLock(request, now = new Date()) {
  if (!isFlightRequest(request) || request.flightReservation === undefined || PAID_STAGE.has(request.paymentStatus)) return null;
  const reservation = request.flightReservation;
  if (reservation?.status === "LEGACY" || reservationHolds(reservation, now)) return null;
  const locked = (code, message) => ({ code, message });
  if (reservation?.status === "UNAVAILABLE") return locked("FLIGHT_UNAVAILABLE", "لم تعد المقاعد متاحة على هذه الرحلة، فلا تدفع. اختر بديلًا أو انتظر اقتراح الوكالة.");
  if (reservation && ["RESERVED", "EXPIRED"].includes(reservation.status)) return locked("RESERVATION_EXPIRED", "انتهت مهلة الحجز المبدئي، فالدفع مغلق. اطلب إعادة التحقق من السعر والتوفر.");
  if (reservation?.status === "MANUAL_REVIEW") return locked("RESERVATION_REVIEW", "يراجع موظف الحجز مع شركة الطيران. يُفتح الدفع بعد التأكد.");
  return locked("RESERVATION_REQUIRED", "جاري تأكيد العملية: يُفتح الدفع بعد تأكيد الحجز المبدئي والسعر والمقاعد.");
}

export const FLIGHT_STATES = Object.freeze({
  NEW: "جاري تأكيد العملية", VERIFYING: "جاري تأكيد العملية", RESERVATION_PENDING: "جاري تأكيد العملية: نحجز مقاعدكم مبدئيًا", RESERVED: "تم الحجز المبدئي، والسعر بانتظار موافقتك",
  AWAITING_PAYMENT: "تم الحجز المبدئي، بانتظار الدفع قبل انتهاء المهلة", PAYMENT_REVIEW: "إيصال الدفع قيد المراجعة", PAID: "تأكد السداد", AWAITING_TICKETING: "تأكد السداد، وجارٍ إصدار التذاكر",
  TICKETED: "صدرت التذاكر", EXPIRED: "انتهت مهلة الحجز المبدئي", UNAVAILABLE: "المقاعد غير متاحة", MANUAL_REVIEW: "يراجع موظف حجزك مع شركة الطيران",
});

/** The reservation's state for every screen. `ticketed`: every passenger has a published ticket. */
export function flightState(request, { ticketed = false, now = new Date() } = {}) {
  const reservation = request.flightReservation;
  if (ticketed) return "TICKETED";
  if (reservation?.status === "MANUAL_REVIEW") return "MANUAL_REVIEW";
  if (request.paymentStatus === "CONFIRMED") return request.executionStartedAt ? "AWAITING_TICKETING" : "PAID";
  if (request.paymentStatus === "UNDER_REVIEW") return "PAYMENT_REVIEW";
  if (!reservation) return "NEW";
  if (reservation.status === "RESERVED") return !reservationHolds(reservation, now) ? "EXPIRED" : request.paymentStatus === "AWAITING_TRANSFER" ? "AWAITING_PAYMENT" : "RESERVED";
  return reservation.status === "LEGACY" ? "AWAITING_PAYMENT" : reservation.status;
}
