// The clock at each airport and port. A stored flight is one instant; what a
// ticket says is that instant on the wall of its own airport. A place that is
// not listed has no zone here: its time is left out, never guessed.
const ZONES = {
  "Africa/Khartoum": ["KRT", "PZU", "KSL", "EBD", "UYL", "ELF", "DOG", "MWE", "GSU", "WHF", "EGN", "SUAKIN", "سواكن", "بورتسودان", "الخرطوم"],
  "Asia/Riyadh": ["JED", "MED", "RUH", "DMM", "TIF", "YNB", "AHB", "TUU", "ELQ", "GIZ", "HAS", "JEDDAH", "جدة", "المدينة المنورة", "الرياض"],
  "Africa/Cairo": ["CAI", "HBE", "ASW", "LXR", "HRG", "SSH", "SPX", "القاهرة", "أسوان"],
  "Africa/Addis_Ababa": ["ADD", "أديس أبابا"], "Africa/Kampala": ["EBB", "عنتيبي"], "Africa/Juba": ["JUB", "جوبا"], "Africa/Nairobi": ["NBO"], "Africa/Ndjamena": ["NDJ"], "Africa/Asmara": ["ASM"], "Africa/Djibouti": ["JIB"], "Africa/Tripoli": ["TIP", "BEN"],
  "Asia/Dubai": ["DXB", "AUH", "SHJ", "DWC"], "Asia/Qatar": ["DOH"], "Asia/Bahrain": ["BAH"], "Asia/Kuwait": ["KWI"], "Asia/Muscat": ["MCT", "SLL"], "Asia/Amman": ["AMM"], "Asia/Beirut": ["BEY"], "Europe/Istanbul": ["IST", "SAW"],
};
const BY_PLACE = new Map(Object.entries(ZONES).flatMap(([zone, places]) => places.map((place) => [place, zone])));

/** "JED" → "Asia/Riyadh"; null when the place is not listed. */
export const zoneOf = (place) => BY_PLACE.get(String(place || "").trim().toUpperCase()) || null;

/** The date and the clock at `place` for this instant, or null. */
export function localOf(instant, place) {
  const zone = zoneOf(place);
  const at = instant ? new Date(instant) : null;
  if (!zone || !at || Number.isNaN(at.getTime())) return null;
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(at).map((part) => [part.type, part.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}`, zone };
}

/** The instant when the clock at `place` shows this date and time, or null. */
export function instantOf(date, time, place) {
  if (!zoneOf(place) || !/^\d{4}-\d{2}-\d{2}$/.test(date || "") || !/^\d{1,2}:\d{2}$/.test(time || "")) return null;
  const wanted = Date.parse(`${date}T${time.padStart(5, "0")}:00Z`);
  if (Number.isNaN(wanted)) return null;
  let at = wanted;
  // Twice: the second pass settles a day on which the clock is changed.
  for (let pass = 0; pass < 2; pass += 1) {
    const shown = localOf(at, place);
    at += wanted - Date.parse(`${shown.date}T${shown.time}:00Z`);
  }
  return new Date(at);
}

/** From midnight to midnight at `place` (Sudan's clock when it is not listed). */
export function dayRange(date, place, days = 1) {
  const clock = zoneOf(place) ? place : "KRT";
  const last = new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  return { start: instantOf(date, "00:00", clock), end: instantOf(last, "00:00", clock) };
}
