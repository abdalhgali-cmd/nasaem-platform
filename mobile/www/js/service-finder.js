// The eight services by name, everyday words and a short guided choice.
// Pure text matching on this device: nothing typed is sent or kept, and no
// price, document or duration is stated here (the agency's catalog says them).
// The website uses an identical copy (web/src/lib/service-finder.js).

export const EIGHT_SERVICES = Object.freeze([
  { key: "umrah", label: "العمرة", start: "ابدأ طلب العمرة", codes: ["SVC-UMRAH", "VISA-UMRAH"], href: "/umrah", place: "saudi", purpose: "umrah", words: ["عمره", "معتمر", "مكه", "المدينه", "الحرم", "حرمين", "باقه عمره", "تاشيره عمره"] },
  { key: "egypt", label: "الموافقة الأمنية لمصر", short: "موافقة مصر", start: "ابدأ طلب الموافقة", codes: ["VISA-EGYPT-CLEARANCE", "SVC-EGYPT-CLEARANCE"], href: "/visas/egypt-security-approval", place: "egypt", purpose: "travel", words: ["مصر", "القاهره", "موافقه", "موافقه امنيه", "تصريح", "تعميم", "ارقين", "حلفا", "معبر", "حربي"] },
  { key: "ethiopia", label: "تأشيرة إثيوبيا", start: "ابدأ طلب تأشيرة إثيوبيا", codes: ["VISA-ETHIOPIA"], href: "/services/ethiopia", place: "ethiopia", purpose: "travel", words: ["اثيوبيا", "الحبشه", "حبشه", "اديس", "اديس ابابا"] },
  { key: "uganda", label: "تأشيرة أوغندا", start: "ابدأ طلب تأشيرة أوغندا", codes: ["VISA-UGANDA"], href: "/services/uganda", place: "uganda", purpose: "travel", words: ["اوغندا", "يوغندا", "كمبالا", "عنتيبي"] },
  { key: "south-sudan", label: "تأشيرة جنوب السودان", short: "جنوب السودان", start: "ابدأ طلب تأشيرة جنوب السودان", codes: ["VISA-SOUTH-SUDAN"], href: "/services/south-sudan", place: "south-sudan", purpose: "travel", words: ["جنوب السودان", "الجنوب", "جوبا"] },
  { key: "family", label: "الزيارة العائلية للسعودية", short: "زيارة عائلية", start: "ابدأ طلب الزيارة", codes: ["VISA-FAMILY-VISIT", "SVC-FAMILY-VISIT"], href: "/visas/saudi-family-visit", place: "saudi", purpose: "visit", words: ["زياره", "زياره عائليه", "عائليه", "دعوه", "استقدام", "بصمه", "السعوديه", "جده", "الرياض"] },
  { key: "ferry", label: "العبّارات", start: "اختر رحلتك البحرية", codes: ["SVC-FERRY"], href: "/ferries", place: "saudi", purpose: "transport", words: ["عباره", "عبارات", "باخره", "بواخر", "بحر", "سفينه", "سواكن", "الجودي", "دليله", "عمان", "مونت اكسبرس", "تذكره باخره"] },
  { key: "flight", label: "تذاكر الطيران", short: "الطيران", start: "ابحث عن رحلة", codes: ["SVC-FLIGHT"], href: "/flights", place: "other", purpose: "transport", words: ["طيران", "تذكره", "تذاكر", "طياره", "رحله", "حجز طيران", "تاركو", "بدر"] },
]);

// The four doors of the home screen; «التأشيرات» opens the five visas and approvals.
export const HOME_GROUPS = Object.freeze([
  { key: "umrah", label: "العمرة", services: ["umrah"], href: "/umrah" },
  { key: "flight", label: "الطيران", services: ["flight"], href: "/flights" },
  { key: "visas", label: "التأشيرات", services: ["egypt", "ethiopia", "uganda", "south-sudan", "family"], href: "/visas" },
  { key: "ferry", label: "العبّارات", services: ["ferry"], href: "/ferries" },
]);

export function serviceByKey(key) {
  return EIGHT_SERVICES.find((service) => service.key === key) || null;
}

/** Each of the eight with its published item, or null when the agency has not published it. */
export function withPublished(catalog) {
  const items = [...(catalog?.services || []), ...(catalog?.visaTypes || [])].filter((item) => item.active !== false);
  const find = (code) => items.filter((item) => String(item.code || "").toUpperCase() === code);
  return EIGHT_SERVICES.map((service) => {
    const candidates = service.codes.flatMap(find);
    // A visa type and its parent service may share one journey: the one that
    // carries the server's own form is the one to open.
    return { ...service, item: candidates.find((item) => item.applicationForm) || candidates[0] || null };
  });
}

// Spelling as people type it: no diacritics, one alef, ha for ta marbuta.
export function plain(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}
const bare = (word) => word.replace(/^(?:وال|بال|لل|ال)(?=.{3})/, "");

/** [{ service, matched }] best first; matched is the word that explains it. */
export function searchServices(query) {
  const wanted = plain(query);
  if (wanted.length < 2) return [];
  const parts = wanted.split(" ").map(bare).filter((part) => part.length > 1);
  return EIGHT_SERVICES.map((service, order) => {
    const targets = [plain(service.label), ...service.words].map((word) => ({ word, target: word.split(" ").map(bare).join(" ") }));
    const whole = parts.join(" ");
    const exact = targets.find(({ target }) => target === whole);
    const starts = exact || targets.find(({ target }) => target.startsWith(whole));
    // Otherwise by how many of the typed words the service knows.
    const known = parts.filter((part) => part.length > 2 && targets.some(({ target }) => target.split(" ").some((piece) => piece.startsWith(part))));
    const score = exact ? 1000 : starts ? 700 : known.length * 25;
    const matched = starts?.word || known[0] || "";
    return { service, matched, score, order };
  }).filter((row) => row.score > 0).sort((a, b) => b.score - a.score || a.order - b.order);
}

// «محتاج مساعدة في الاختيار؟»: where, then only if needed why.
export const FINDER_PLACES = Object.freeze([
  { key: "saudi", label: "السعودية" },
  { key: "egypt", label: "مصر" },
  { key: "ethiopia", label: "إثيوبيا" },
  { key: "uganda", label: "أوغندا" },
  { key: "south-sudan", label: "جنوب السودان" },
  { key: "other", label: "وجهة أخرى" },
]);
export const FINDER_PURPOSES = Object.freeze({
  saudi: [
    { key: "umrah", label: "أداء العمرة", service: "umrah", why: "لأنك ذاهب إلى السعودية للعمرة. تختار تأشيرة فقط أو برنامجًا كاملًا." },
    { key: "visit", label: "زيارة قريب مقيم هناك", service: "family", why: "لأن قريبًا مقيمًا في السعودية يدعوك أو يدعو أسرتك." },
    { key: "ferry", label: "تأشيرتي جاهزة وأريد باخرة", service: "ferry", why: "لأن التأشيرة معك وتحتاج رحلة بحرية بين سواكن وجدة." },
    { key: "flight", label: "تأشيرتي جاهزة وأريد طيرانًا", service: "flight", why: "لأن التأشيرة معك وتحتاج تذكرة طيران." },
  ],
  egypt: [
    { key: "approval", label: "أحتاج موافقة لدخول مصر", service: "egypt", why: "لأن دخول مصر يحتاج موافقة أمنية. تختار بالطيران أو بالمعبر البري." },
    { key: "flight", label: "معي الموافقة وأريد تذكرة", service: "flight", why: "لأن الموافقة معك وتحتاج تذكرة فقط." },
  ],
});
export function finderResult(place, purpose) {
  const options = FINDER_PURPOSES[place];
  if (options) {
    const match = options.find((option) => option.key === purpose);
    if (!match) return null;
    return { service: serviceByKey(match.service), why: match.why, others: options.filter((option) => option !== match).map((option) => serviceByKey(option.service)) };
  }
  const service = EIGHT_SERVICES.find((candidate) => candidate.place === place);
  if (!service) return null;
  const visa = place !== "other";
  return {
    service,
    why: visa ? `لأن وجهتك تحتاج تأشيرة، ويمكنك إضافة تذكرة الطيران في الطلب نفسه.` : "لأن هذه الوجهة خارج تأشيراتنا المباشرة. نبحث لك عن رحلة، ويفيدك الموظف بما يلزم للدخول.",
    others: visa ? [serviceByKey("flight")] : [],
  };
}
