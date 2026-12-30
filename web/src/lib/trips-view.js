// «رحلاتي»: the words around a journey the server listed (backend
// modules/trips/trips.js). The website uses an identical copy
// (web/src/lib/trips-view.js). Every clock is the one of its own place.
const arabic = (value) => String(value).replace(/\d/g, (digit) => "٠١٢٣٤٥٦٧٨٩"[digit]);
const plural = (n, one, two, few, many) => (n === 1 ? one : n === 2 ? two : n < 11 ? `${arabic(n)} ${few}` : `${arabic(n)} ${many}`);

export const TRIP_TABS = [["UPCOMING", "القادمة"], ["COMPLETED", "المكتملة"], ["CANCELLED", "الملغاة"]];
export const TRIP_EMPTY = { UPCOMING: "لا رحلة قادمة الآن. تظهر هنا بعد أن تحجز الوكالة مقعدك.", COMPLETED: "لا رحلات مكتملة بعد.", CANCELLED: "لا رحلات ملغاة." };
export const TRIP_ART = { FLIGHT: "flight", FERRY: "ferry", UMRAH: "umrah" };
export const FILE_GROUPS = [["VISA", "التأشيرات"], ["TICKET", "التذاكر"], ["OTHER", "الموافقات وملفات أخرى"], ["INVOICE", "الفواتير"]];

export const tripDay = (date) => (/^\d{4}-\d{2}-\d{2}$/.test(date || "") ? new Intl.DateTimeFormat("ar-SD-u-nu-arab-ca-gregory", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`)) : "");
export const hoursText = (minutes) => [Math.floor(minutes / 60) ? plural(Math.floor(minutes / 60), "ساعة", "ساعتان", "ساعات", "ساعة") : "", minutes % 60 ? plural(minutes % 60, "دقيقة", "دقيقتان", "دقائق", "دقيقة") : ""].filter(Boolean).join(" و");

/** «بعد ٣ أيام»; without a recorded time only the days are counted. */
export function countdownText(trip, now = Date.now()) {
  if (trip.state !== "UPCOMING") return "";
  const timed = Boolean(trip.departure || trip.legs[0]?.startsAt);
  const minutes = Math.floor((Date.parse(trip.startsAt) - now) / 60_000);
  if (minutes < 0) return timed ? "بدأت الرحلة" : "اليوم";
  if (minutes >= 1440) return `بعد ${plural(Math.floor(minutes / 1440), "يوم واحد", "يومين", "أيام", "يومًا")}`;
  return timed ? `بعد ${minutes >= 60 ? plural(Math.floor(minutes / 60), "ساعة", "ساعتين", "ساعات", "ساعة") : plural(Math.max(1, minutes), "دقيقة", "دقيقتين", "دقائق", "دقيقة")}` : "غدًا";
}
export const placeText = (place, places = {}) => places[place]?.city || place;

/** The length of a stage, and that the two clocks differ when they do. */
export function legFacts(leg, places = {}) {
  const ahead = leg.clockDifferenceMinutes;
  return [
    leg.reportBy && `الحضور قبل السفر: الساعة ${leg.reportBy}`,
    leg.durationMinutes && `مدة الرحلة الفعلية: ${hoursText(leg.durationMinutes)}`,
    ahead ? `ساعة ${placeText(leg.to, places)} ${ahead > 0 ? "تسبق" : "تتأخر عن"} ساعة ${placeText(leg.from, places)} بـ${hoursText(Math.abs(ahead))}` : "",
    leg.connectionMinutes && `مدة التوقف: ${hoursText(leg.connectionMinutes)}`,
    leg.cabin && `الدرجة: ${leg.cabin}`,
    leg.baggage && `الأمتعة: ${leg.baggage}`,
    leg.conditions && `الشروط: ${leg.conditions}`,
  ].filter(Boolean);
}
export const warningText = (warning, places = {}) => (warning.code === "SEPARATE_TICKETS"
  ? `هذه الرحلة بحجز منفصل عن رحلتك السابقة، وبينهما ${hoursText(warning.gapMinutes)} في ${placeText(warning.place, places)}. استلم أمتعتك وأعد تسليمها، ولا تنتظرك الشركة الثانية إن تأخرت الأولى.` : "");
/** Where the file of a list row is read from, on the customer's own channel ("customer" or "tracking"). */
export const filePath = (channel, file) => `/${channel}/requests/${encodeURIComponent(file.requestId)}/${file.type === "INVOICE" ? "payment-receipt" : `deliverables/${encodeURIComponent(file.id)}`}/file`;
