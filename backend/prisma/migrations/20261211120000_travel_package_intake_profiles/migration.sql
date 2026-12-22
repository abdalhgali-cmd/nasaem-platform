-- Add the missing travel context to existing family, honeymoon and business
-- packages. Preserve administrator questions (including inactive aliases),
-- prices, service publication settings and submitted checklist snapshots.
BEGIN;
WITH packages(code) AS (
  VALUES ('SVC-PKG-FAMILY'), ('SVC-PKG-HONEYMOON'), ('SVC-PKG-BUSINESS')
), fields(key, name, description, type, sort_order, aliases) AS (
  VALUES
    ('package_destination', 'الوجهة', 'اكتب الدولة والمدينة اللتين تريد زيارتهما.', 'TEXT', 1, ARRAY['الوجهة','الوجهة المطلوبة','وجهة الرحلة','دولة الوجهة','Destination']::text[]),
    ('package_start_date', 'تاريخ بداية الرحلة', 'تاريخ بداية الرحلة المطلوب؛ تؤكد الوكالة التوفر قبل الحجز.', 'DATE', 2, ARRAY['تاريخ بداية الرحلة','تاريخ البداية','تاريخ السفر','تاريخ المغادرة','Departure date']::text[]),
    ('package_return_date', 'تاريخ العودة', 'اختر تاريخًا بعد تاريخ بداية الرحلة.', 'DATE', 3, ARRAY['تاريخ العودة','تاريخ نهاية الرحلة','تاريخ الانتهاء','Return date']::text[])
), parents AS (
  SELECT s.id AS service_id, fields.*
  FROM packages JOIN "Service" s ON s.code = packages.code
  CROSS JOIN fields
)
INSERT INTO "VisaRequirement" (id, "serviceId", name, description, "attachmentType", type, scope, required,
  "sortOrder", active, "maxFiles", "allowedMimeTypes", "reviewRequired", "ocrEnabled", "createdAt", "updatedAt")
SELECT 'service_intake_' || md5(p.service_id || ':' || p.key),
  p.service_id, p.name, p.description, p.key, p.type::"RequirementType", 'CASE'::"RequirementScope", true,
  p.sort_order, true, 1, ARRAY[]::TEXT[], true, false, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM parents p
WHERE NOT EXISTS (
  SELECT 1 FROM "VisaRequirement" r
  WHERE r."serviceId" = p.service_id
    AND (r."attachmentType" = p.key OR EXISTS (SELECT 1 FROM unnest(p.aliases) AS alias(name) WHERE lower(alias.name) = lower(r.name)))
)
ON CONFLICT (id) DO NOTHING;
COMMIT;
