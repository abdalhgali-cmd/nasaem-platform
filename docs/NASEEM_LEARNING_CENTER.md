# مركز تعليم نسيم — خطة التنفيذ والعقد الآمن

## الحالة الحالية

**IMPLEMENTED / TESTED LOCALLY:** نواة `learning/import-preview.js` فقط؛ 22 اختبارًا اصطناعيًا. لا API أو UI أو تخزين دائم أو RAG أو اعتماد منشور بعد. لا ZIP/CSV في النواة الحالية؛ تُرفض صراحة بدل فك أرشيف غير محمي. لا تُعرض نتيجة regex باعتبارها محتوى آمنًا للإرسال إلى نموذج.

## تدفق البيانات المستهدف

ملفات مصرح بها → تحقق الملفات وحدود الأرشيف → تحديد تاريخ/طرف الوكالة → parsing → إخفاء محلي → مراجعة الخصوصية → مرشحات → اعتماد مدير بنسخة → فهرس خاص بالمؤسسة → retrieval محدود → بيانات أسعار حية مستقلة → صياغة وتحقيق الرد → outbox. لا مسار تلقائي من upload إلى إجابة العميل.

المعاينة تحسب hash للبايتات لتأسيس كشف التطابق لاحقًا؛ هذا **ليس** idempotency دائمًا بعد. تعيد `NEEDS_REVIEW` و`eligibleForRetrieval: false`. أسماء المرسلين تتحول إلى `SPEAKER_n`؛ لا يفترض أن المرسل الآخر عميل أو أن الاسم يثبت موظفًا. قائمة agencySenders تأكيد صريح من المستورد. تحتفظ بالتاريخ المدني وتطلب DMY/MDY عند غموض الصيغة؛ timezone غير مفترض.

## قائمة التنفيذ القابلة للتحويل إلى GitHub tasks

| المهمة | الأولوية/الاعتماد | معيار القبول والاختبارات | الجهد/المخاطر |
| --- | --- | --- | --- |
| LC-00 إغلاق مخاطر المحادثة والميزانية | P0؛ قبل ربط RAG/مزود مدفوع | لا رد آلي بعد takeover، ولا فقد تحديث/تجاوز ميزانية عند تزامن عمليتين؛ PostgreSQL races وfake transport | 2–4 أيام، مرتفع |
| LC-01 استيراد محلي TXT/JSON | P1 بعد السلامة | النواة موجودة؛ المتبقي API manager-only، rate/size limits، preview RTL، RBAC baseline، auth/CSRF/organization tests | 1–2 يوم، متوسط |
| LC-02 ZIP وعدة ملفات | P1 بعد LC-01 | لا استخراج إلى filesystem؛ منع traversal/absolute paths/symlinks؛ حد compressed/decompressed/ratio/entries؛ corrupt archive وbomb fixtures؛ الملفات الوسيطة لا تُفتح | 1–2 يوم، مرتفع |
| LC-03 نماذج التخزين والمراجعة | P1 بعد LC-01 | organization FK، hash unique ضمن المؤسسة، version CAS، status transitions، approvedBy/At، audit ذري، retention؛ migration اصطناعية وrollback/backfill موثقان | 2–3 أيام، مرتفع |
| LC-04 المرشحات وأسلوب الحديث | P1 بعد LC-03 | سؤال/سياق/رد موظف مصحح، labels، كشف سعر تاريخي، flags للتعارض/حقن التعليمات؛ لا auto-approve؛ مسودة style profile ومدير يعتمد | 2–3 أيام، متوسط |
| LC-05 اعتماد/رفض/أرشفة/رجوع | P1 بعد LC-04 | batch approval يراجع versions وصلاحية المؤسسة لكل عنصر، إعادة الاعتماد تحدث revision، history محفوظ؛ RBAC وconcurrent edits وrevoke tests | 1–2 يوم، مرتفع |
| LC-06 retrieval provider محلي | P1 بعد LC-05 | Arabic normalized keyword ranking، حدود نتائج/context، approved وغير expired ومؤسسة واحدة وخدمة active؛ لا تسرب rejected أو archived؛ interface لsemantic لاحقًا | 2–3 أيام، مرتفع |
| LC-07 evaluation مستقل | P1 بعد LC-06 | تقسيم على مستوى conversation hash، dataset اصطناعي منضبط، صفر خلط train/eval؛ قياس intent/slots/privacy/pricing/handoff/latency قبل/بعد، بلا نسب مختلقة | 1–2 يوم، متوسط |
| LC-08 Fare Bridge والتسعير | P1 بالتوازي بعد audit | fixtures Tarco/Badr والعملات الست وأعمار الركاب، لا تخمين طفل/رضيع ولا أسعار صفر، quarantine، FX/margin missing، replay/retry؛ دون monitor فعلي قبل العثور عليه | 2–4 أيام، مرتفع |
| LC-09 provider/STT | P1 بعد LC-00 | mocks timeout/budget/circuit، أسماء وأسعار من المصادر الرسمية، SSRF/media bounds، حذف مؤقت، لا مفاتيح APK؛ real call بموافقة جديدة | 2–3 أيام، مرتفع |
| LC-10 واجهات وتعليمات الموظف | P2 بعد عقود API | أقسام مستقلة للمراجعة/style/eval داخل اللوحة الحالية؛ RTL/keyboard/mobile، no raw private logs، simulator منفصل؛ Playwright | 2–4 أيام، متوسط |
| LC-11 قبول وإصدار | بعد الجميع | CI على SHA نهائي، schema review، backup/runbook/rollback، تقرير staging proposal، **انتظار موافقة المالك**؛ لا merge/deploy ضمن التنفيذ الحالي | 1–2 يوم، مرتفع |

الجهود تقديرات أيام عمل وليست وعدًا بالإنجاز أو نسبًا مقاسة. لا نضيف pgvector أو خدمة مدفوعة قبل تقييم المتاح. JSON المعرفة الحالي محدود وله واجهة موجودة؛ يبقى كما هو مع قفل التزامن. بيانات التعليم تحتاج علاقات وإصدارات واستعلامات مستقلة بدل تضخيم Setting. تصميم migration يسبق تنفيذها، ويُختبر مع fixtures فقط.

## مستندات وموافقات لازمة عند مراحلها

تُحدّث وثائق التشغيل القائمة وتُنشأ ARCHITECTURE / AI_CONFIGURATION / KNOWLEDGE_GUIDE / SECURITY_REVIEW / TEST_REPORT / DEPLOYMENT_RUNBOOK / ROLLBACK_PLAN / ADMIN_USER_GUIDE عند تنفيذ محتواها، لا كملفات فارغة توحي باكتمال مراحل. تقرير الاستلام الحالي هو NASEEM_HANDOVER.

يلزم لاحقًا أرشيف WhatsApp TXT/ZIP مصرح به، وتحديد صيغ التواريخ وطرف الموظف وسياسة الاحتفاظ. لن نبحث في محادثات المستخدم الشخصية أو نرسل أرشيفًا خارجيًا. غياب الأرشيف لا يمنع اختبارات اصطناعية أو استكمال الكود. بيانات الأسعار/الهوامش المدخلة تجاريًا ومزود الصوت المدفوع والنشر وربط الرقم الرسمي تحتاج موافقات مستقلة؛ لم تُطلب الآن لأن تلك الإجراءات لم تصل لمرحلة التنفيذ.
