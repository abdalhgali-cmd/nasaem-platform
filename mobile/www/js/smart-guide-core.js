import { hubVisaTypes, travelPackageItems } from "./service-view.js";

// Public, deterministic helper; never handles personal data or fabricates availability.
export const GUIDE_CHOICES = Object.freeze([
  { key: "umrah", icon: "umrah", label: "أريد التقديم للعمرة", help: "الاطلاع على باقات العمرة المنشورة ومتطلباتها" },
  { key: "egypt", icon: "shield-check", label: "أحتاج موافقة أمنية لمصر", help: "اختيار طريقة الدخول واستعراض المتطلبات" },
  { key: "flights", icon: "plane", label: "أريد تذاكر طيران", help: "تحديد الرحلة والمسافرين ليتابع فريق الوكالة طلبك" },
  { key: "hotels", icon: "hotel", label: "أريد حجز فندق", help: "إرسال المدينة ومواعيد الإقامة والغرف المطلوبة" },
  { key: "ferries", icon: "ship", label: "أريد حجز باخرة", help: "تحديد الرحلة البحرية والتاريخ والمسافرين" },
  { key: "visas", icon: "visa", label: "أريد تأشيرة زيارة أو عمل أو تأشيرة دولية", help: "اختيار نوع التأشيرة من الأنواع المنشورة ومتطلباتها" },
  { key: "tasheel", icon: "calendar", label: "أريد موعد تساهيل", help: "تحديد بلد التقديم والمركز ونوع التأشيرة" },
  { key: "packages", icon: "package", label: "أريد باقة سفر", help: "برامج العائلات وشهر العسل ورحلات العمل" },
  { key: "tracking", icon: "requests", label: "أريد متابعة طلب سابق", help: "متابعة الطلب من خلال نظام الوكالة" },
]);

const SERVICE_CODES = {
  umrah: ["SVC-UMRAH", "VISA-UMRAH"],
  egypt: ["VISA-EGYPT-CLEARANCE-AIR", "VISA-EGYPT-CLEARANCE-BORDER", "VISA-EGYPT-CLEARANCE", "SVC-EGYPT-CLEARANCE"],
  flights: ["SVC-FLIGHT"],
  hotels: ["SVC-HOTEL"],
  ferries: ["SVC-FERRY"],
  tasheel: ["SVC-TASHEEL"],
};

export function guideService(catalog, key) {
  const codes = SERVICE_CODES[key];
  if (!codes) return null;
  const items = [...(catalog?.services || []), ...(catalog?.visaTypes || [])].filter(item => item.active !== false);
  return codes.map(code => items.find(item => String(item?.code || "").toUpperCase() === code)).find(Boolean) || null;
}

export function guideOutcome(key, catalog) {
  if (key === "tracking") return { action: "track" };
  if (!GUIDE_CHOICES.some(choice => choice.key === key)) return { action: "unknown" };
  if (key === "visas" || key === "packages") {
    const services = key === "visas" ? hubVisaTypes(catalog) : travelPackageItems(catalog);
    return services.length ? { action: "choose", services } : { action: "unavailable" };
  }
  const service = guideService(catalog, key);
  return service ? { action: "service", service } : { action: "unavailable" };
}
