# استلام نسيم — 10 ديسمبر 2026

## الحالة المثبتة

- المستودع `abdalhgali-cmd/nasaem-platform`؛ `main`: `2c40487d22e8a4ebd67a9fdf8e7eb0d175ed5480`.
- `dev/naseem` و`claude/naseem-whatsapp-bot-as5dn5` متطابقان: `dcd68219f4db48468a4f05d256c471e96f31ca3d`؛ الفرق بينهما صفر. أُنشئ worktree مستقل وفرع `feature/naseem-learning-handover-20261210` منهما، دون تعديل فروع Claude.
- فرق هذا التطوير عن main: 125 ملفًا، 13,542 إضافة و19 حذفًا وقت الاستلام. ليست كلها تغييرات Codex؛ معظمها عمل Claude المستلم.
- [CI على dcd6821](https://github.com/abdalhgali-cmd/nasaem-platform/actions/runs/48512357353): **1410/1410 backend، 211/211 Playwright**؛ Frontend وFare Bridge وfares-app والاستعادة وبوابة Staging ناجحة. لم تُجمع أعداد الاختبارات المتداخلة.
- إخفاقا CI على `f2ea8fb` و`66d605f` سابقان للنسخة الناجحة؛ لا يُستنتج منهما فشل dcd6821 ولا نجاح أي تعديل جديد.
- توجد Draft PRs أخرى #210–#212 تخص التطبيق/العمرة؛ لم تُدمج في هذا الفرع ولم تُهمل. ليست موافقةً على نشرها.

## Railway: قراءة فقط

المشروع `spirited-luck`؛ بيئة Staging `78065235-670d-4ba0-a203-bed9f7ad3c53`.

| المكوّن | النسخة المنشورة وفق deployment metadata | معرف النشر | الحالة |
| --- | --- | --- | --- |
| adaptable-quietude | `66d605f97128697b03092c25e868f536c85eb6b8` | `c357c202-9f09-4816-8ebf-b5957578bf8f` | SUCCESS |
| nasaem-website-staging | `c8dae208a1f9055ffc7904ca89e5da564b777c1f` | `d00e2371-c5d0-4eff-845c-a62b9760f139` | SUCCESS |

**تحذير:** توجد 6 تغييرات معلقة أنشئت قبل عمل Codex (patch `faa86311-6d84-46d3-8a93-b8b40b2a1d34`)، تشمل نقل مصدر الخدمتين من `dev/naseem` إلى `staging/deploy` وتثبيت SHA. قرأتها ولم أطبّقها أو ألغها. `describe_service` يعرض إعدادات مع التغييرات المعلقة؛ ليس دليلًا بمفرده على مصدر الخدمة الحي. لا دفع إلى dev/naseem أو staging/deploy.

وجود `INTERNAL_API_URL` في أسماء إعدادات الموقع مثبت؛ قيمته الصحيحة لم تُتحقق بهذه القراءة. وجود أسماء مفاتيح Meta/ingest لا يثبت صلاحيتها أو تسليم الرسائل. لا قراءة لقيم الأسرار، ولا رسائل Meta أو طلبات أسعار مدفوعة خلال الاستلام.

## خريطة الموجود

- `backend/src/modules/whatsapp-bot/`: routes، توقيع webhook، idempotency، محادثات/outbox، dialect/NLU/dialog، knowledge، AI provider layer، pricing/fare-store/fare-quote، transport/STT.
- `backend/prisma/schema.prisma`: `WaConversation`, `WaMessage`, `SupplierFare`, `BotMarginRule`؛ معلومات المعرفة والاستهلاك في `Setting`. عدد migrations الحالي 76. لا جداول تعليم قائمة ولا نضيف جداول مكررة.
- `web/src/components/admin/whatsapp-bot-manager.tsx` و`whatsapp-bot-knowledge.tsx`: لوحة المحادثات والمحاكي والمعرفة، تحت `/admin/whatsapp`.
- `scripts/fare-bridge/fare_bridge.py`: bridge قائم واختبارات stdlib؛ dry-run وstaging allow-list موجودان. مصدر المراقبات على جهاز المكتب لم يُفحص بعد.
- `fares-app/`: تطبيق موظفين مستقل 2.1.0 مع Capacitor وطبقة web واختباراتها؛ لا يُخلط بتطبيق العملاء `mobile/`.
- `docs/whatsapp-bot.md` و`scripts/fare-bridge/README.md` يظلان مرجعَي التشغيل الحاليين؛ هذا التقرير لا يستبدلهما.

## سجل مخاطر أولي، وليس تدقيقًا مكتملًا لكل النظام

| المعرف | المشكلة المثبتة/حد الفحص | الأولوية | الإجراء |
| --- | --- | --- | --- |
| NS-01 | routes الإدارية تقرأ جداول WhatsApp وSetting بلا organization scoping | P0 | حارس مؤقت يرفض غير مؤسسة الوكالة، حتى للمدير؛ عزل متعدد المؤسسات الكامل يحتاج mapping للمرسل وschema |
| NS-02 | `saveKnowledge` يقرأ version ثم upsert بلا قفل | P0 | قفل transaction advisory قبل القراءة، يشمل أول إنشاء؛ اختبار كاتبين متزامنين |
| NS-03 | release_gate لا يعتمد مباشرة على E2E أو backup_restore | P0 | إضافتهما إلى needs؛ سكربت النشر الحالي يفحص checks الأخرى أيضًا، فلا ندّعي وقوع نشر غير آمن بسببه |
| NS-04 | `maybeReturnToBot` و`setMode` و`staffReply` تقرأ/تكتب دون بروتوكول موحد لملكية المحادثة | P0 | اختبار race وإثبات السلوك، ثم قفل/lease للتحويل والإرسال؛ لم يُصلح في هذه الدفعة |
| NS-05 | AI usage يقرأ Setting ثم يكتب، والسقف يُفحص قبل الاستدعاء دون حجز تكلفة ذري | P0 قبل تفعيل مدفوع | ميزانية محجوزة ذرية وledger، تعافٍ من timeout، لا تفعيل مزود مدفوع الآن |
| NS-06 | default model/STT names والأسعار في ai.js ليست دليل توفر حالي | P1 | تحقق من مصادر المزود الرسمية قبل الاعتماد، إعداد قابل للتعديل؛ لا استدعاء فعلي أو تسعير مدفوع معتمد |
| NS-07 | regex لا يثبت إزالة الأسماء/العناوين من نص حر | P0 للتعليم | كل استيراد NEEDS_HUMAN_REVIEW، لا إرسال خارجي أو retrieval تلقائي |
| NS-08 | خطة النشر المعلقة لا تطابق النسخة الخضراء الأخيرة | P0 تشغيل | لا تطبيق قبل تقرير SHA وموافقة مستقلة؛ احتفظ بالمعلق كما هو |
| NS-09 | اختبار المحادثة الطويلة يفترض تفعيل صنف مصر المشترك بواسطة اختبار سابق؛ فشل على seed نظيف | P1 | fixture يحدد القيم المطلوبة ويستعيدها في finally؛ لا إعادة seed متكررة |

## ما نفذه Codex في هذه الدفعة

حارس NS-01، قفل NS-02، اعتمادا NS-03، واختبارات عزل/تزامن. نواة معاينة استيراد offline لـTXT/JSON مع pseudonyms، تحديد دور الموظف صراحة، تاريخ مدني دون تخمين timezone، حدود الحجم/العدد، إخفاء أنماط حساسة والأسعار القديمة ووسم injection. لا endpoint جديد ولا شاشة تعليم ولا اعتماد/RAG في هذه النواة؛ لا ندّعي اكتمال مركز التعليم.

التغييرات محلية/على فرع مستقل فقط إلى حين PR. لا دمج أو نشر أو migration حية أو تغيير سعر أو secret أو رقم Meta. التعليمات الحالية تلغي الاستناد إلى موافقات النشر القديمة.

## دليل التحقق المحلي

- PostgreSQL 16 على loopback `127.0.0.1:65439`، قاعدة جديدة `nasaem_learning_test_20261210`؛ 76 migration + seed اصطناعي ناجحة. لم يُستخدم DATABASE_URL حي. رفض Windows ربط المنفذ القديم؛ استُخدم منفذ آخر دون تغيير إعدادات النظام.
- `whatsappBotHandoverSafety` + `whatsappBotKnowledge` + `rbacMatrix`: **40/40**، بلا skip.
- `naseemLearningPreview`: **22/22**، دون DB أو شبكة أو AI.
- تطبيق الأسعار `fares-app`: **9/9**. تشغيل جميع مجموعات البوت مع preview: **207/208** قبل إصلاح NS-09؛ إعادة مجموعة المحادثات بعد الإصلاح **19/19**. لا يُعاد وصف التشغيل الأول كناجح ولا تُجمع نتائجه مع الإعادة باعتبارها تشغيلًا واحدًا.
- Python غير متاح محليًا عبر python/py/python3؛ لم تعمل اختبارات bridge محليًا. في CI الأول للـPR الجديد نجح job Fare bridge، وكذلك fares-app والموقع والاستعادة؛ حالة SHA النهائي تُقرأ من PR ولا تُفترض من هذا التشغيل.
- لا اختبار هاتف أو تسجيل صوت حقيقي أو أرشيف عملاء حقيقي أو load test أو استعادة إنتاج في هذه الدفعة. CI للتغييرات الجديدة لا يُنسب إلى CI قاعدة الفرع.

خطة التنفيذ ومعايير قبول مركز التعليم في [NASEEM_LEARNING_CENTER.md](NASEEM_LEARNING_CENTER.md). الأدلة السابقة محفوظة في تقارير platform-readiness والعمرة، ولا تُعاد نسبتها للدفعة الجديدة.
