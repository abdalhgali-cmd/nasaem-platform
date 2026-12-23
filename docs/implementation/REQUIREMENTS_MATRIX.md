# مصفوفة المتطلبات

الأعمدة: المعرّف · المتطلب · الحالة · الملفات · قاعدة البيانات · المسارات · الاختبارات · العائق.

## مشترك (PR 1)

| المعرّف | المتطلب | الحالة | الملفات | قاعدة البيانات | المسارات | الاختبارات | العائق |
|---|---|---|---|---|---|---|---|
| CORE-01 | فتح كل خدمات الوكالة في الموقع والتطبيق (#215) | TESTED | دمج #215 | `20261211120000_travel_package_intake_profiles` | — | السلسلة الكاملة | — |
| CORE-02 | منع شراء خدمة تغيّر سعرها أو أُوقفت أثناء الدفع (BE-01، ‏#217، ‏#223) | TESTED | `customer-portal.service.js` | — | `POST /api/customer/orders` | `customerOrderPricingMode`، `customerOrderFeatureFlags` | — |
| CORE-03 | أيام العمل والعطل ومدة الإنجاز المستهدفة | TESTED | `working-calendar/`، `working-calendar-manager.tsx` | `Setting` | `GET/PUT /api/working-calendar` | `serviceFoundation`، `service-program-calendar` | — |
| CORE-04 | طلب تغيير لا يُنفَّذ إلا بموافقة موظف، مع حفظ القيمتين | TESTED | `service-changes/`، `case-changes.tsx` | `ServiceChangeRequest` | `…/requests/:id/changes`، `/api/service-changes` | `serviceFoundation` | — |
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

## العمرة (S01، ‏PR 3)

Migration: `20261222170000_umrah_group_schedules`. الاختبارات: `umrahGroupSchedule`، `umrah-journey-view.test.mjs`، `service-program-umrah-group.spec.ts`.

| المعرّف | المتطلب | الحالة | أين | ملاحظة |
|---|---|---|---|---|
| S01-01 | ثلاثة خيارات فقط: تأشيرة، طيران، بحر | TESTED | #225 وما قبله | لا عمرة برية |
| S01-02 | ضامن لكل سبعة كحد أقصى عبر الطلبات المفتوحة | TESTED | #219، ‏#230 | قرار 2026-12-14 |
| S01-03 | «في انتظار صدور التأشيرة» | TESTED | `request-progress.js` | لتأشيرة العمرة فقط |
| S01-04 | صف مستقل لكل معتمر بحالاته، وملاحظة داخلية | TESTED | `umrah-visa-state.js`، `umrah-visa-details.js` | حالتان جديدتان: لدى الجهة المختصة، تحتاج مراجعة |
| S01-05 | عرض تذكرة عبّارة أو طيران بعد الإصدار دون حجب التأشيرة | TESTED | `umrah-ticket-booking.js` | السعر بعرض من الوكالة |
| S01-06 | برنامج مشترك للفوج يُنشر للعملاء مرتباً زمنياً | TESTED | `umrah-group-schedule.js`، `group-program.tsx` | — |
| S01-07 | «تحديث مواعيد الفوج»: مواعيد فقط، حفظ السابق، إبلاغ الجميع، بلا رسوم | TESTED | نفسها | إرسال واتساب: B-05 |
| S01-08 | تأكيد المورد منفصل، ويُطلب من جديد بعد أي تغيير | TESTED | نفسها | — |
| S01-09 | عزل الأفواج بين الوكالات | TESTED | `umrah-groups.service.js` | لم يكن موجوداً |

## الموافقة الأمنية لمصر (S02، ‏PR 4)

Migration: `20261222200000_egypt_approval_valid_until`. الاختبارات: `egyptCirculationRules`، `egypt-circulation.test.mjs`، `service-program-egypt-circulation.spec.ts`.

| المعرّف | المتطلب | الحالة | أين | ملاحظة |
|---|---|---|---|---|
| S02-01 | موافقة فقط بلا تاريخ، أو مع تذكرة طيران (جوي) أو باص (بري) ببيانات الرحلة | TESTED | `egypt-ticket-option.js`، النموذجان | السعر بعرض من الوكالة |
| S02-02 | عدة مسافرين في الطلب، وموافقة جماعية بملف واحد | TESTED | موجود، وأُضيف للموقع | — |
| S02-03 | الصلاحية 3 أشهر، وعروض بمدة أخرى، والمدفوع يبقى على ما اشتراه، والبداية من تاريخ الإصدار | TESTED | `egypt-terms.js`، إعدادات الموقع | — |
| S02-04 | بيانات السفر من صفحة المتابعة | TESTED (الخادم والتطبيق) | `egypt-circulation.tsx` | كان الموقع يحيل العميل إلى واتساب |
| S02-05 | قاعدة 72 ساعة | TESTED | `egypt-circular-timing.js` | تُحسب من وقت التقديم |
| S02-06 | الطارئ: 100 دولار للمسافر، باختيار صريح وبعد عرض السعر، والأقصر يذهب للموظف بلا رسوم | TESTED | `egypt-emergency.js`، `service-addons/` | سداد مستقل بفاتورته |
| S02-07 | «تغيير موعد التعميم» و«طلب إعادة التعميم» بموافقة موظف، مجاناً، مع حفظ السابق | TESTED | `egypt-circular-change.js` | — |
| S02-08 | لوحة مرتبة زمنياً بفلاتر التاريخ وخط السير والطريقة والحالة | TESTED | `egypt-queue.service.js`، `/admin/egypt` | أُضيف: طلبات التغيير، أقل من المدة، الطارئ |
| S02-09 | الرسوم غير قابلة للاسترداد: تنبيه قصير فقط | TESTED | `egypt-terms.js` | — |

## تأشيرات إثيوبيا وأوغندا وجنوب السودان (S03–S05، ‏PR 5)

لا migration: بيانات الطلب في `intakeData.application`. الاختبارات: `countryVisas`، `application-view.test.mjs`، `service-program-country-visas.spec.ts`.

| المعرّف | المتطلب | الحالة | أين | ملاحظة |
|---|---|---|---|---|
| S03-01 | خدمة مستقلة لكل دولة فوق أساس واحد | TESTED | `country-visas.js`، `setup-country-visas.js` | صفحات `/services/ethiopia` و`uganda` و`south-sudan` |
| S03-02 | نموذج واحد يصفه الخادم للموقع والتطبيق | TESTED | `application-forms/`، `application-form.tsx`، `application-form.js` | تستعمله الخدمات التالية |
| S03-03 | تأشيرة فقط أو مع طيران، ورحلة لكل مسافر | TESTED | نفسها | رحلة المسافر الأول تُستعمل للبقية ما لم تختلف |
| S03-04 | الجواز والصورة لكل مسافر إلزاميان، والتذكرة والفندق اختياريان | TESTED | `application-forms.service.js` | يفحصها الخادم أيضاً |
| S03-05 | 72 ساعة عمل من تأكيد السداد، مع تنبيه تعارض المواعيد | TESTED | `application-requests.js` | مستهدفة لا مضمونة |
| S04-01 | السريع لأوغندا فقط: 24 ساعة و50 دولاراً قابلة للتعديل | TESTED | `country-visas.js` | — |
| S03-06 | إصدار جزئي: الطلب لا يكتمل قبل كل المسافرين | TESTED | موجود، مع حالة لكل مسافر | — |
| S03-07 | تغيير تاريخ السفر بموافقة الموظف | TESTED | `application-requests.js` | — |
| S03-08 | عرض تذكرة بعد الإصدار، بلا تكرار | TESTED | نفسها | السعر بعرض من الوكالة |
| S03-09 | الأسعار | BLOCKED_EXTERNAL | `/admin/service-prices` | B-01: تعمل «السعر بعد المراجعة» |

## الزيارة العائلية للسعودية (S06، ‏PR 6)

قاعدة البيانات: `20261222230000_family_visit` ‏(`SupportingDocument`، `BiometricAppointment`). الاختبارات: `familyVisit`، `application-view.test.mjs`، `service-program-family-visit.spec.ts`، ورحلة الزيارة في `service-journeys` و`mobile-app`.

| المعرّف | المتطلب | الحالة | أين | ملاحظة |
|---|---|---|---|---|
| S06-01 | عائلة كاملة في طلب واحد بمستنداتها الأساسية | TESTED | `family-visit.js`، نموذج الخادم | — |
| S06-02 | قواعد القرابة قابلة للضبط، وموافقة الأب لمن دون 18 | TESTED | `family-visit-rules.js`، `family-visit-manager.tsx` | الحالات غير الواضحة لمراجعة موظف، لا رفض آلي |
| S06-03 | حالات المستند: الصورة، المراجعة، الأصل، التوثيق، الجاهزية | TESTED | `supporting-documents.js`، `family-visit-case.tsx` | نقص المستند لا يمنع الدفع |
| S06-04 | مساعدة مدفوعة في المستندات بموافقة العميل | TESTED | `service-addons/` | بلا سعر: عرض من الوكالة. خيار 170 ريالاً لم يُنفَّذ |
| S06-05 | السعر حسب العمر، بلا فئات متداخلة، مع إظهار الفجوات | TESTED | `service-prices/` | B-02 |
| S06-06 | إيصالات السفارة متاحة للعميل | TESTED | `family-visit.routes.js` | لا تُحسب تأشيرة |
| S06-07 | موعد البصمة: تفضيل العميل، حجز الموظف، البديل بموافقة العميل | TESTED | `biometric-appointments.js` | موعد مفتوح واحد لكل طلب |
| S06-08 | عدم الحضور 285 ريالاً للشخص، منفصل عن رسوم التغيير، ولا يُفرض آلياً | TESTED | نفسها | قابلة للتعديل |
| S06-09 | التذكيرات: قبل 24 ساعة، بعد الموعد، ثم متابعة المنصة | TESTED | `travel-reminders.service.js` | مرور الوقت لا يثبت الحضور |
| S06-10 | تسليم كل تأشيرة فور صدورها، ثم الطيران والعبّارة وسؤال كرت الحمى الصفراء | TESTED | `application-requests.js` | — |

## العبّارات (S07، ‏PR 7)

قاعدة البيانات: `20261222235000_ferry_booking` ‏(`FerryVessel`، `FerryFare`، `FerryScheduleImport`، `FerrySailingMessage`، `TicketCase`، وأعمدة على `FerrySchedule` و`ContactRequest`). الاختبارات: `ferryBooking`، `application-view.test.mjs`، `service-program-ferry.spec.ts`.

| المعرّف | المتطلب | الحالة | أين | ملاحظة |
|---|---|---|---|---|
| S07-01 | الاتجاهان والشركات والسفن ودرجات كل سفينة | TESTED | `ferry-catalog.js`، `setup-ferry-fleet.js`، `/admin/ferries` | الشركة تُختار لكل رحلة؛ مشغّل «الجودي» غير محدد (B-03) |
| S07-02 | جدول الشهر: يدوي وExcel وCSV، بمراجعة قبل النشر وبلا تكرار | TESTED | `ferry-import.js` | — |
| S07-03 | جدول PDF أو صورة | PARTIAL | نفسها | يُعرض الملف ويُدخل الموظف الرحلات؛ لا قراءة آلية |
| S07-04 | بيانات الراكب المتفق عليها فقط | TESTED | `ferry-booking.js` | الاسم الرباعي والجواز والميلاد والجنسية |
| S07-05 | الفئات العمرية بعمر يوم السفر، قابلة للضبط لكل سفينة | TESTED | `ferry-fares.js` | — |
| S07-06 | الأسعار حسب الشركة والسفينة والاتجاه والدرجة والعمر والرحلة والفترة | TESTED | `FerryFare` | لا تغيّر طلباً سابقاً. القيم: B-03 |
| S07-07 | الحجز والدفع المباشر، ثم حجز الشركة، ثم التذاكر | TESTED | `ferry-booking.js` | لا تظهر عبارة «أكدت الشركة» إلا بعد تسجيل مرجعها |
| S07-08 | تذكرة واحدة لمجموعة «الجودي»، ولغيرها ملف لكل راكب، مع إصدار جزئي | TESTED | `workflow-policy.js` | — |
| S07-09 | رسالة لركاب رحلة، بسجل التسليم وإعادة المحاولة | TESTED | `ferry-messages.js` | لا أرقام ظاهرة. واتساب: B-05 |
| S07-10 | تعديل التذكرة: المبالغ، الموافقة، السداد، تأكيد الشركة، ثم التذكرة الجديدة | TESTED | `ticket-cases/` | السابقة تبقى للتدقيق |
| S07-11 | الإلغاء والاسترداد بتفصيل وموافقة وإثبات تحويل، مرة واحدة | TESTED | `ticket-cases/`، `/admin/invoices` | رقم الحساب للمالية فقط ويُخفى بعد التحويل |

## الطيران (S08، ‏PR 8)

قاعدة البيانات: `20261223010000_flight_reservations` ‏(`FlightReservation`، `FlightReservationAttempt`، `FlightProviderState`، `FlightSyncJob`، وتفاصيل الرحلة على `SupplierFare`، ورقم التذكرة). الاختبارات: `flightReservations`، `serviceJourneys`، `application-view.test.mjs`، `service-program-flight.spec.ts`.

| المعرّف | المتطلب | الحالة | أين | ملاحظة |
|---|---|---|---|---|
| S08-01 | عقد موحّد لمصادر الطيران | TESTED | `flight-providers.js` | المصدر العامل: موظف الحجز يدوياً |
| S08-02 | ربط آلي مع تاركو وبدر وGNS | BLOCKED_EXTERNAL | نفسها | B-04. المحوّلات معلنة «لا يوجد ربط» ولا تتصل بأحد |
| S08-03 | أسعار برنامج «تاركو مونيتور» | TESTED (الاستقبال) | `POST /api/whatsapp-bot/fares/ingest`، `scripts/fare-bridge` | البرنامج نفسه ليس في هذا المستودع؛ لم يُختبر على جهاز الوكالة |
| S08-04 | قراءة مجدولة بطابور دائم، وتكرار أعلى للقريب والمطلوب، وإيقاف مؤقت للمصدر المتعثر | TESTED (ببديل اختبار) | `flight-sync.js`، `/admin/flight-sources` | لا مصدر متصل اليوم |
| S08-05 | بحث من المخزّن، وتقويم، وأقرب الأيام | TESTED | `flight-offers.js` | التفصيل غير المعروف يبقى فارغاً |
| S08-06 | الفئات العمرية يوم السفر، ورضيع لكل بالغ، ومنع تكرار المسافر | TESTED | `flight-reservations.service.js` | — |
| S08-07 | القراءة الذكية للجواز في نماذج الخدمات | TESTED | `application-forms/passport-reader.js` | تأشيرات الدول الثلاث والزيارة والعبّارات في الموقع والتطبيق، والطيران في التطبيق. نموذج الطيران في الموقع يُكتب يدوياً. تملأ الفارغ فقط، والصورة لا تُخزَّن |
| S08-08 | الدفع مغلق حتى تأكيد الحجز والسعر والمقاعد | TESTED | `flight-policy.js` | لكل طلبات الطيران، من أي شاشة |
| S08-09 | منع الحجز المكرر، ومطابقة الإجابة المفقودة قبل أي محاولة | TESTED (ببديل اختبار) | نفسها | المجهول يذهب لموظف |
| S08-10 | تغيّر السعر أو نفاد المقاعد قبل الدفع، والتعارض بعده | TESTED | نفسها | بعد الدفع: تصعيد فقط |
| S08-11 | مهلة الدفع بعدّاد، وإغلاق عند الانتهاء، وإعادة التحقق | TESTED | نفسها | الإيصال المرسل في الوقت يُراجع بأولوية |
| S08-12 | إصدار يدوي: رقم وملف لكل مسافر، والآلي متوقف | TESTED | `flight-case.tsx` | مرجع PNR مرفوض كرقم تذكرة |
| S08-13 | التعديل والإلغاء والاسترداد وعدم الحضور | TESTED | `ticket-cases/` | الموظف يفتح الحالات الخاصة |

## تشغيل الخدمات (PR 9)

Migration: `20261223120000_service_operations`. الاختبارات: `serviceOperations`، `supportChat`، `support-view.test.mjs`، `service-program-operations.spec.ts`.

| المعرّف | المتطلب | الحالة | الملفات | المسارات | العائق |
|---|---|---|---|---|---|
| OPS-01 | الإسناد حسب القسم والدور والتوفر والدوام والحد والضغط، مع أولوية الانتظار | TESTED | `staff-departments/` | `/api/staff-departments…` | — |
| OPS-02 | إعادة الإسناد بسبب، مع السابق والجديد والوقت والفاعل، وبقاء كل بيانات الطلب | TESTED | `contact-requests.service.js`، `case-workspace.tsx` | `PATCH …/:id/assign` | — |
| OPS-03 | أقسام المالية وخدمة العملاء والإدارة، والعضوية في أكثر من قسم | TESTED | `departments.js` | نفسها | — |
| SEC-01 | تفويض مالي مستقل للموظف، والاعتماد مرفوض بدونه على الخادم | TESTED | `auth.middleware.js`، `users/` | `PATCH /api/users/:id/finance-access` | — |
| SEC-02 | قصر تعديل طلبات القسم على أعضائه (اختياري) | TESTED | `organization.middleware.js` | كل مسارات تعديل الطلب | — |
| SEC-03 | لا تصل للعميل الأولوية ولا الموظف ولا الملاحظات الداخلية ولا سجل الإجراءات الداخلي | TESTED | `contact-request-tracking.service.js`، `customer-portal.service.js` | ردود العميل | — |
| EXP-01 | «تسريع الطلب» مجاناً مرة لكل مرحلة، مع رفع الأولوية والتنبيه والمؤشر والسجل | TESTED | `request-expedite/` | `…/requests/:id/expedite` | — |
| CHAT-01 | محادثة نص وصوت وملفات، عامة أو عن طلب، مع القراءة والإشعار والتحويل والإغلاق | TESTED | `support-chat/`، `support-inbox.tsx`، `support-chat.tsx`، `screens/support.js` | `…/support/conversations`، `/api/support-chat` | الصوت على هاتف فعلي: B-08 |
| CHAT-02 | المساعد يجيب من المعرفة المعتمدة والأسعار المنشورة وحالة الطلب، ثم يحوّل لموظف | TESTED | `support-assistant.js` | نفسها | تفريغ الصوت ونموذج اللغة يحتاجان مفتاحاً؛ بدونهما يعمل بالقواعد ويحوّل الصوت لموظف |
| CHAT-03 | اقتراح رد كمعرفة بعد حذف بيانات العميل، وكشف التعارض | TESTED | `support-chat.service.js`، `learning.service.js` | `…/knowledge` | — |
| CHAT-04 | التقييم، وتنبيه المدير عند المنخفض، والموظف يرى تقييمه فقط | TESTED | نفسها | `/api/support-chat/ratings` | — |
| DASH-01 | متابعة الطلبات: جديدة ومتأخرة وتسريع وانتظار العميل والدفع والحجز والإصدار ومهل الطيران، مع البحث والفلاتر | TESTED | `operations-overview/`، `workboard.tsx` | `/api/operations-overview` | — |
| NTF-01 | إشعار واحد للرد حتى يُقرأ، ويفتح المحادثة نفسها | TESTED | `support-chat.service.js`، `notification-core.js` | — | الإشعارات الفورية (Push) غير مربوطة |

## القبول (PR 10)

بلا migration. الاختبارات: `acceptanceScenarios`، `branches`، `service-program-passport`، `service-program-drafts`، `service-program-three-countries`. كل سيناريو إلزامي مقابل اختباره في `SCENARIOS.md`.

| المعرّف | المتطلب | الحالة | أين | ملاحظة |
|---|---|---|---|---|
| UX-01 | حفظ ما كُتب في نماذج الخدمات بعد إعادة التحميل أو إغلاق التطبيق | TESTED | `typed-draft.ts`، `application-form.js`، `flight-booking-client.tsx` | 14 يوماً على الجهاز نفسه، والملفات لا تُحفظ |
| DASH-02 | إدارة الفروع | TESTED | `branches/`، `branches-manager.tsx` في `/admin/users` | الإضافة والإيقاف كانا موجودين؛ أُضيف التعديل والأعداد. وكانت الواجهة تعرض فروع كل الوكالات؛ عُزلت. ربط موظف موجود بفرع غير متاح من الشاشة |
| QA-01 | قناة رموز التحقق لأرقام الاختبار على QA وحدها | TESTED على QA | `backend/src/modules/qa-otp/`، `/admin/qa-otp` | `GET /api/qa/otp-inbox` للمدير. الاختبار: `qaOtpInbox`. لا تعمل خارج `staging` |
| QA-02 | الرحلات الثماني على QA في الموقع وواجهة التطبيق | TESTED على QA | `web/qa-acceptance/` | `QA_REPORT.md` |
| QA-03 | فتح الملفات في عارض الهاتف | TESTED على محاكي | `FileViewerPlugin.java`، `open-file.js` | الهاتف الفعلي لم يُختبر (B-08) |
