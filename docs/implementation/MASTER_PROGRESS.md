# تنفيذ الخدمات الثماني — سجل التقدم

الحالات: `NOT_STARTED` · `PARTIAL` · `IMPLEMENTED` · `TESTED` (اختبار آلي ناجح) · `VERIFIED` (دليل CI على SHA محدد) · `BLOCKED_EXTERNAL`.
بدائل الاختبار (mocks) لا تُسجَّل كتكامل حي.

نقطة البداية: `#231` (885d6d0). كل PR مسودة فوق سابقه؛ لا دمج في main ولا نشر.

| # | الفرع | المحتوى | الحالة |
|---|---|---|---|
| 1 (#233) | `feat/services-foundation-20261222` | دمج #215، حماية #223، تقويم العمل، طلبات التغيير، منع تكرار المسافر | TESTED |
| 2 (#234) | `feat/services-pricing-invoices-20261222` | الأسعار والعملات والتسويات والفواتير | TESTED |
| 3 (#235) | `feat/umrah-group-schedules-20261222` | مواعيد أفواج العمرة | TESTED |
| 4 (#236) | `feat/egypt-circulation-rules-20261222` | قواعد الموافقة والتعميم | TESTED |
| 5 (#237) | `feat/country-visas-20261222` | إثيوبيا وأوغندا وجنوب السودان | TESTED |
| 6 (#238) | `feat/family-visit-20261222` | الزيارة العائلية | TESTED |
| 7 (#239) | `feat/ferry-booking-20261222` | العبّارات، وتعديل التذاكر وإلغاؤها | TESTED |
| 8 (#240) | `feat/flight-providers-20261222` | الطيران: البحث والحجز المبدئي والمهلة والتذاكر | TESTED (يدوياً؛ لا ربط آلي) |
| 9 | `feat/service-operations-20261222` | الإسناد والدوام والتسريع والمحادثة ومتابعة الطلبات والتفويض المالي | TESTED |
| 10 | `feat/services-acceptance` | القبول والتقرير النهائي | NOT_STARTED |
