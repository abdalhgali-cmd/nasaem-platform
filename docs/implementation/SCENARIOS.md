# السيناريوهات الإلزامية مقابل الاختبارات

كل صف هنا يشير إلى اختبار آلي موجود (الملف ثم جزء من اسمه كما كُتب). نتائج التشغيل في `TEST_RESULTS.md`.
الملفات التي تبدأ بـ `service-program` اختبارات متصفح في `web/e2e`، والبقية في `backend/tests`. لا مورد حقيقياً ولا رسائل ولا تحويلات حقيقية في أي منها.

## العمرة

| السيناريو | الملف | الاختبار |
|---|---|---|
| معتمر واحد | `umrahJourneyFlow` | VISA_ONLY, one pilgrim |
| 7 معتمرين بضامن واحد | `umrahGuarantors` | one guarantor (older clients send only the phone): 7 pilgrims accepted |
| 8 معتمرين بضامن واحد (مرفوض) | `umrahGuarantors` | 7 pilgrims accepted, 8 refused |
| 8 معتمرين بضامنين | `acceptanceScenarios` | 8 and 14 pilgrims fit two guarantors |
| 14 معتمراً بضامنين | `umrahGuarantors` | two guarantors with 7 pilgrims each |
| 15 معتمراً يحتاجون ثلاثة | `acceptanceScenarios` | 15 need a third |
| إقامة غير واضحة (قراءة يدوية، لا تخمين) | `umrahGuarantors` | reading a residence permit automatically is not enabled |
| تعديل الضامن | `umrahGuarantors` | staff move pilgrims between guarantors |
| إصدار جزئي للتأشيرات | `umrahJourney` | three pilgrims: one visa issued is not all visas issued |
| تأشيرة لدى جهة خارجية | `umrahGroupSchedule` | with the external authority or needing review |
| رفع تأشيرة لمسافر محدد | `umrahJourneyFlow` | visas one by one |
| تأجيل فوج | `service-program-umrah-group` | postpone the group |
| تحديث مواعيد كل المعتمرين | `umrahGroupSchedule` | moves dates only |
| إشعارات الفوج | `umrahGroupSchedule` | everyone told |
| بقاء محتوى الباقة | `umrahGroupSchedule` | orders, prices and package stay |

## الموافقة الأمنية لمصر

| السيناريو | الملف | الاختبار |
|---|---|---|
| موافقة بلا تاريخ سفر | `egyptCirculationRules` | the trip is required only with a ticket |
| موافقة جوية فقط | `egyptApprovalWorkflow` | staff issue the approval with a date |
| موافقة مع تذكرة طيران | `egyptReceiptAndFlight` | REQUEST opens exactly one linked flight inquiry |
| موافقة برية فقط | `egyptClearanceVariants` | land entry point |
| موافقة برية مع باص | `egyptCirculationRules` | overland: a linked bus inquiry |
| مجموعة بصورة موافقة واحدة | `egyptApprovalWorkflow` | several travelers: the approval is issued only when every traveler is covered |
| صلاحية 3 أشهر | `egyptCirculationRules` | an offer applies until its last day |
| عرض بصلاحية شهر | `service-program-egypt-circulation` | a timed one-month offer shows on the form |
| تغيير العرض بعد الدفع | `egyptCirculationRules` | what was bought is what counts |
| التعميم قبل أكثر من 72 ساعة | `egyptCirculationRules` | STANDARD, EMERGENCY, REVIEW |
| قبل 72 ساعة بالضبط | `egyptCirculationRules` | STANDARD, EMERGENCY, REVIEW |
| قبل أقل من 72 ساعة | `egyptCirculationRules` | STANDARD, EMERGENCY, REVIEW |
| الطارئ و100 دولار للمسافر | `egyptCirculationRules` | only by an explicit choice at the shown price |
| تغيير التعميم قبل الإصدار | `egyptCirculationRules` | submitted: the date moves only after the agency approves |
| إعادة التعميم بعد الإصدار | `egyptCirculationRules` | issued: «طلب إعادة التعميم» |
| إعادة مجانية ضمن المهلة | `egyptCirculationRules` | without a fee |
| انتظار موافقة الموظف على التغيير | `service-program-egypt-circulation` | an issued circular moves only after the agency approves |
| إشعار مستقل للموافقة وللتعميم | `egyptApprovalWorkflow` | the approval and the circular are two messages |

## إثيوبيا وأوغندا وجنوب السودان

| السيناريو | الملف | الاختبار |
|---|---|---|
| تأشيرة فقط، الدول الثلاث، موقعاً وتطبيقاً | `service-program-three-countries` | sent from the website and from the app |
| تأشيرة مع طيران | `countryVisas` | visa with a flight |
| بلا فندق (اختياري) | `countryVisas` | tickets and hotel stay optional |
| بلا تذكرة (اختياري) | `countryVisas` | tickets and hotel stay optional |
| 72 ساعة عمل | `serviceFoundation` | 72 working hours skip Friday |
| عطلة أثناء المعالجة | `serviceFoundation` | Saturday and official holidays |
| السريع لأوغندا | `service-program-country-visas` | Uganda on the website: two travelers, express |
| تعديل رسوم السريع | `countryVisas` | express is Uganda's only, and follows the setting |
| مجموعة | `service-program-country-visas` | Uganda on the website: two travelers |
| إصدار جزئي | `countryVisas` | partial issuance keeps the request open |
| مستند إلزامي ناقص | `countryVisas` | one traveler without a photo: refused |
| دورة كاملة حتى فتح التأشيرة (جنوب السودان) | `service-program-three-countries` | South Sudan: price, transfer, finance, issuance |

## الزيارة العائلية

| السيناريو | الملف | الاختبار |
|---|---|---|
| ابن / ابنة | `familyVisit` | each relation asks for its own evidence |
| أم | `familyVisit` | each relation asks for its own evidence |
| زوجة | `familyVisit` | each relation asks for its own evidence |
| قرابة من جهة الأم | `familyVisit` | each relation asks for its own evidence |
| قرابة عن طريق الزوجة | `familyVisit` | each relation asks for its own evidence |
| اختلاف ترتيب الاسم | `familyVisit` | a name difference asks for a declaration |
| الإشهاد القضائي | `familyVisit` | a name difference asks for a declaration |
| قاصر مع أمه والداعي غير الأب | `familyVisit` | under 18: the father's consent unless the father invites |
| أقل من 18 / يوم إتمام 18 | `familyVisit` | the birthday itself counts |
| 49 و50 وأكثر | `acceptanceScenarios` | 49 takes the first price, 50 and over the second |
| الدفع مع نقص مستند | `familyVisit` | missing evidence does not stop the submission or the payment |
| إيصال السفارة | `familyVisit` | embassy receipts are the customer's to open |
| مركز بورتسودان | `familyVisit` | preferred date → booked |
| إضافة مركز آخر | `familyVisit` | another center: only administrators add it |
| اقتراح الأحد والاثنين | `serviceFoundation` | preferred weekdays come first |
| منع الحجز في العطلة | `familyVisit` | a holiday is refused |
| اقتراح موعد بديل | `service-program-family-visit` | appointment proposed by staff and accepted by the customer |
| موافقة العميل على البديل | `familyVisit` | an alternative date waits for the customer |
| عدم الحضور 285 ريالاً للشخص | `familyVisit` | missed: SAR 285 per person |
| تذكير الموظف بالموعد | `familyVisit` | reminders: the day before |
| إصدار تأشيرة واحدة ضمن مجموعة | `familyVisit` | each visa is delivered at once |
| التنزيل فور الإصدار | `familyVisit` | each visa is delivered at once |
| نقص كرت الحمى الصفراء | `familyVisit` | then flight or ferry |

## العبّارات

| السيناريو | الملف | الاختبار |
|---|---|---|
| سواكن ← جدة | `service-program-ferry` | website: two passengers, exact total |
| جدة ← سواكن | `ferryBooking` | Jeddah to Suakin has its own sailings |
| الجودي، عمان، دليلة، مونت إكسبريس | `acceptanceScenarios` | the four approved vessels exist |
| درجة السرير والمقعد | `acceptanceScenarios` | each with only its own classes |
| رضيع وطفل وبالغ وحدود الأعمار | `ferryBooking` | infant under 2, child 2 to under 12 |
| عدة سفن في يوم واحد | `ferryBooking` | two vessels on one date are two sailings |
| رفع الجدول نفسه مرتين | `ferryBooking` | the same sheet again adds nothing |
| جدول غير واضح | `ferryBooking` | what is unclear is left for a person |
| تعديل السعر | `ferryBooking` | a newer fare applies to new bookings |
| ملف مجموعة واحد للجودي | `ferryBooking` | one file each except Al-Joudi's group file |
| تذكرة لكل راكب في غيرها | `ferryBooking` | one file each except Al-Joudi's group file |
| إصدار جزئي للتذاكر | `service-program-ferry` | tickets one by one |
| تأجيل الرحلة | `ferryBooking` | postponing one moves its own passengers only |
| رسالة لركاب الرحلة | `ferryBooking` | one message reaches each booking once |
| تعديل مدفوع | `ferryBooking` | a change: quoted, accepted, paid |
| إلغاء واسترداد | `ferryBooking` | a cancellation: exact breakdown |

## الطيران

| السيناريو | الملف | الاختبار |
|---|---|---|
| بحث من البيانات المتزامنة | `flightReservations` | the day's stored flights |
| لا رحلات، وأقرب يوم بديل | `flightReservations` | none on that day shows the nearest days |
| رحلة مباشرة | `service-program-flight` | website: nearest day, request, reservation |
| رحلة بتوقف | `flightReservations` | a connecting flight shows its stop |
| ذهاب وعودة | `flightReservations` | a round trip is one request with both legs |
| اختلاف العملات | `pricingInvoices` | exact decimals and conversion through SDG |
| تغيّر السعر | `flightReservations` | another price than the one shown |
| فشل تحديث السعر | `flightReservations` | a failing source pauses alone |
| تعطل المورد | `flightReservations` | a failing source pauses alone |
| حجز مبدئي ومنع الدفع قبله | `flightReservations` | payment is closed until reservation |
| مرجع حجز موجود | `flightReservations` | one live reservation |
| مطابقة بعد انقطاع الاتصال | `flightReservations` | a lost answer is looked up and never sent again |
| منع تكرار الحجز | `flightReservations` | one live reservation: pressed twice |
| انتهاء مهلة الدفع | `flightReservations` | after the deadline payment closes |
| إيصال قبل الانتهاء | `flightReservations` | a receipt sent in time keeps the case |
| الاعتماد المالي | `service-program-flight` | payment, ticket |
| إصدار يدوي | `flightReservations` | a reference is not a ticket |
| الإصدار الآلي متوقف | `flightReservations` | automatic ticketing cannot be turned on |
| تعديل التذكرة وإلغاؤها | `flightReservations` | then a change or cancellation |
| استرداد | `flightReservations` | each refunded once |
| عدم حضور الراكب | `flightReservations` | a no-show with the airline's fee |
| إلغاء من الشركة | `flightReservations` | then the airline cancels |

## المالية والصلاحيات

| السيناريو | الملف | الاختبار |
|---|---|---|
| السداد الناقص لا يُعتمد | `pricingInvoices` | less than owed is never confirmed |
| إيصال تحويل مكرر | `transferReference` | the same transfer for another request |
| سداد زائد | `pricingInvoices` | more than owed: confirmed for the owed amount only after finance decides |
| موظفان ماليان معاً | `transferReference` | decided once when two accountants confirm together |
| فاتورة واحدة لكل دفعة | `pricingInvoices` | one invoice per approved payment |
| فشل البريد | `requestEmailDelivery` | the provider is briefly down |
| تنزيل الفاتورة | `pricingInvoices` | downloadable by its owner and finance only |
| تغيّر الصرف قبل الدفع | `service-program-pricing` | the customer confirms the new amount before paying |
| سعر الطلب المدفوع لا يتغير | `egyptAdminPricing` | a price change never reprices an existing request |
| العميل لا يرى طلب غيره | `acceptanceScenarios` | the owner, a stranger, the employee, finance |
| موظف بلا تفويض لا يعتمد دفعة | `serviceOperations` | only with the independent financial authorization |
| منع الوصول للمستندات | `acceptanceScenarios` | the owner, a stranger, the employee, finance |
| منع تكرار الاسترداد | `ferryBooking` | one refund with its evidence |

## ما لا تثبته هذه الاختبارات

- **الإقامة غير الواضحة:** لا قراءة آلية للإقامة. يراجعها الموظف ويطلب صورة أوضح بمسار رفض المستند العام، وهو مختبر على الجواز (`umrahJourneyFlow`) لا على الإقامة بالاسم.
- **القرابة عن طريق الزوجة والإشهاد القضائي:** تُختبر قاعدة المستند المطلوب. الحكم على كفاية المستند قرار موظف.
- **الاستعلام الدوري وانقطاع المورد في الطيران:** ببديل اختبار. لا شركة متصلة.
- **واتساب والبريد:** يُختبر التسجيل وإعادة المحاولة ببديل محلي. لم تُرسل رسالة حقيقية.
- **الهاتف الفعلي:** لم يُختبر. اختبارات التطبيق تشغّل واجهته في متصفح، ولا تثبت الكاميرا ولا الميكروفون ولا الإشعارات.
