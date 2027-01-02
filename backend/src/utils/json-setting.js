// One JSON setting per organization (key "<name>:<organizationId>"), always
// read through its schema: a missing, broken or hand-edited value falls back,
// field by field, to the defaults, so it can never stop a worker or a
// customer screen. Saving validates the whole value, is serialized by an
// advisory lock and leaves an audit row with the old and new values — the
// same rules as the Egypt alert settings.
import prisma from "../config/database.js";
import { redactSensitive } from "./activityLog.js";

const clone = (value) => JSON.parse(JSON.stringify(value));

export function defineJsonSetting({ name, schema, defaults, auditAction, check = null }) {
  const keyFor = (organizationId) => (organizationId ? `${name}:${organizationId}` : name);

  function normalize(raw) {
    let value = {};
    try {
      value = typeof raw === "string" ? JSON.parse(raw) : raw || {};
    } catch {
      value = {};
    }
    const result = clone(defaults);
    for (const [field, fieldSchema] of Object.entries(schema.shape)) {
      if (value?.[field] === undefined) continue;
      const parsed = fieldSchema.safeParse(value[field]);
      if (parsed.success) result[field] = parsed.data;
    }
    return result;
  }

  async function read(organizationId = null, db = prisma) {
    const row = await db.setting.findUnique({ where: { key: keyFor(organizationId) } });
    return normalize(row?.value);
  }

  async function save(input, { userId = null, organizationId = null } = {}) {
    const parsed = schema.safeParse(input);
    if (!parsed.success) return { error: "INVALID_SETTINGS", details: parsed.error.flatten() };
    const problem = check?.(parsed.data);
    if (problem) return { error: problem.code || "INVALID_SETTINGS", message: problem.message, details: problem.details };
    const key = keyFor(organizationId);
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
      const before = await read(organizationId, tx);
      const value = JSON.stringify(parsed.data);
      await tx.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
      await tx.activityLog.create({
        data: { userId, organizationId, action: auditAction, entity: "Setting", entityId: key, oldValue: redactSensitive(before), newValue: redactSensitive(parsed.data) },
      });
      return { settings: parsed.data, before };
    });
  }

  return { name, defaults, schema, keyFor, normalize, read, save };
}

/** GET / PUT handlers for one setting. */
export function jsonSettingHandlers(setting) {
  return {
    async get(req, res, next) {
      try {
        return res.json({ success: true, data: { settings: await setting.read(req.user.organizationId), defaults: setting.defaults } });
      } catch (error) {
        next(error);
      }
    },
    async put(req, res, next) {
      try {
        const result = await setting.save(req.body, { userId: req.user.id, organizationId: req.user.organizationId });
        if (result.error) return res.status(400).json({ success: false, code: result.error, message: result.message || "القيم المدخلة غير صالحة. راجع الحقول ثم احفظ.", errors: result.details });
        return res.json({ success: true, data: { settings: result.settings } });
      } catch (error) {
        next(error);
      }
    },
  };
}
