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

## الأسعار والدفع والفواتير (PR 2)

Migration: `20261222140000_pricing_invoices_reconciliation`. الاختبارات: `pricingInvoices`، `payment-rate.test.mjs`، `service-program-pricing.spec.ts`.

| المعرّف | المتطلب | الحالة | الملفات | المسارات | العائق |
|---|---|---|---|---|---|
| PRC-01 | أسعار مؤرخة بنهاية وعروض وفئات عمرية بلا تداخل، مع كشف الفجوات | TESTED | `service-prices/` | `/api/service-prices` | الأسعار نفسها: B-01…B-03 |
| PRC-02 | السعر يحسبه الخادم ببنود مفصلة، ويؤكده العميل | TESTED | `fixed-price.js` | `POST /api/contact-requests` | — |
| PRC-03 | سعر الصرف وقت الدفع، وموافقة العميل على المبلغ الجديد | TESTED | `payable-rate.js`، شاشات الدفع | `…/payment-rate`، `…/payment-access/rate` | — |
| PRC-04 | غياب سعر الصرف يوقف الدفع بالجنيه مع شرح وإعادة محاولة | TESTED | نفسها | نفسها | — |
| PRC-05 | إخفاء التكلفة والهامش عن العميل | TESTED | `public-price.js` | كل ردود العميل | — |
| PRC-06 | العملات الست، والمحاسب يدير الصرف | TESTED | `service-prices-manager.tsx` | `/api/flights/admin/rates` | — |
| PAY-01 | مبلغ ناقص أو زائد أو بعملة أخرى يذهب للتسوية ولا يُؤكَّد | TESTED | `payment-reconciliation.js` | `…/reconciliations` | — |
| PAY-02 | لا سداد جزئي | TESTED | نفسها | — | — |
| INV-01 | فاتورة PDF واحدة لكل دفعة معتمدة، ببنودها | TESTED | `receipt-pdf.js`، `payment-receipts.service.js` | `…/payment-receipt/file` | — |
| INV-02 | نسخة مصححة مرقمة والأصل محفوظ | TESTED | نفسها | `/api/finance/invoices/:id/corrections` | — |
| INV-03 | التوقيع صورة يرفعها المدير فقط | TESTED | `invoice-signature.js` | `/api/finance/invoice-signature` | B-06 |
| INV-04 | البريد لا يوقف التنزيل، والإعادة لا تكرر الفاتورة | TESTED | `customer-messages.service.js` | — | — |
| INV-05 | فاتورة دفعات الطلبات القديمة (Order) وحجوزات الطيران | PARTIAL | `payment-receipts.service.js` | `/api/customer/orders/:id/invoice` | تُنزَّل ولا تُرسل بالبريد |
