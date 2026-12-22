// What a ferry booking is made of: classes, directions, sailing states and
// the events staff message about. Vessels, operators and fares are data.
export const FERRY_CLASSES = Object.freeze({
  BED: "تذكرة بسرير",
  SEAT: "مقعد",
  FIRST_BED: "درجة أولى بسرير",
  PULLMAN_SEAT: "بولمان بمقعد",
});
export const PORTS = Object.freeze({ SUAKIN: "سواكن", JEDDAH: "جدة" });
// Stored on a sailing as its two ports, so earlier schedules read the same.
export const DIRECTIONS = Object.freeze({
  SUAKIN_JEDDAH: { origin: PORTS.SUAKIN, destination: PORTS.JEDDAH, label: "من سواكن إلى جدة" },
  JEDDAH_SUAKIN: { origin: PORTS.JEDDAH, destination: PORTS.SUAKIN, label: "من جدة إلى سواكن" },
});
export const directionOf = ({ origin, destination }) => Object.keys(DIRECTIONS).find((key) => DIRECTIONS[key].origin === origin && DIRECTIONS[key].destination === destination) || null;

export const SAILING_STATUS = Object.freeze({ SCHEDULED: "في موعدها", POSTPONED: "مؤجلة", CANCELLED: "ملغاة", DEPARTED: "أبحرت" });
export const BOOKABLE_STATUSES = Object.freeze(["SCHEDULED", "POSTPONED"]);
export const SAILING_EVENTS = Object.freeze({
  POSTPONEMENT: "تأجيل الرحلة", ARRIVE_BY: "تغيير موعد الحضور", TIME_CHANGE: "تغيير موعد الإبحار",
  CANCELLATION: "إلغاء الرحلة", PORT: "تعليمات الميناء", OTHER: "تنبيه من الوكالة",
});

export const day = (date) => new Date(date).toISOString().slice(0, 10);
export const dateValue = (text) => new Date(`${text}T00:00:00.000Z`);
export const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
