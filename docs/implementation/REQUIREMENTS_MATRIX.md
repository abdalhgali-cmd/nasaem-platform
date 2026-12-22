# مصفوفة المتطلبات

الأعمدة: المعرّف · المتطلب · الحالة · الملفات · قاعدة البيانات · المسارات · الاختبارات · العائق.

## مشترك (PR 1)

| المعرّف | المتطلب | الحالة | الملفات | قاعدة البيانات | المسارات | الاختبارات | العائق |
|---|---|---|---|---|---|---|---|
| CORE-01 | فتح كل خدمات الوكالة في الموقع والتطبيق (#215) | TESTED | دمج #215 | `20261211120000_travel_package_intake_profiles` | — | السلسلة الكاملة | — |
| CORE-02 | منع شراء خدمة تغيّر سعرها أو أُوقفت أثناء الدفع (BE-01، ‏#217، ‏#223) | TESTED | `customer-portal.service.js` | — | `POST /api/customer/orders` | `customerOrderPricingMode`، `customerOrderFeatureFlags` | — |
| CORE-03 | أيام العمل والعطل ومدة الإنجاز المستهدفة | TESTED | `working-calendar/`، `working-calendar-manager.tsx` | `Setting` | `GET/PUT /api/working-calendar` | `serviceFoundation`، `service-program-calendar` | — |
| CORE-04 | طلب تغيير لا يُنفَّذ إلا بموافقة موظف، مع حفظ القيمتين | TESTED (الخادم) | `service-changes/` | `ServiceChangeRequest` | `…/requests/:id/changes`، `/api/service-changes` | `serviceFoundation` | الشاشات مع أول خدمة تستعمله (PR 4) |
| CORE-05 | منع تكرار المسافر داخل الطلب | TESTED | `contact-requests.service.js` | — | `POST /api/contact-requests` | `serviceFoundation` | — |
