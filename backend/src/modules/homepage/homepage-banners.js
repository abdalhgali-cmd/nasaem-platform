// The home page's notices: written by the content roles, shown while visible,
// inside their dates, and only when the service they open is published.
import { z } from "zod";
import prisma from "../../config/database.js";
import { logActivity } from "../../utils/activityLog.js";
import { requireRole } from "../../middleware/auth.middleware.js";
import { upsertSiteAsset } from "../site-assets/site-assets.service.js";

const moment = z.preprocess((v) => (v === "" ? null : v), z.string().datetime({ offset: true, message: "التاريخ غير صالح" }).nullable()).transform((v) => (v ? new Date(v) : null));
const body = z.object({
  title: z.string().trim().min(2, "اكتب العنوان").max(80, "العنوان حتى 80 حرفًا"), description: z.string().trim().max(160, "الوصف حتى 160 حرفًا").nullish().transform((v) => v || null),
  serviceCode: z.string().trim().min(3, "اختر الخدمة").max(80), visible: z.boolean().default(false), startsAt: moment.default(null), endsAt: moment.default(null), sortOrder: z.coerce.number().int().min(0).max(999).default(0),
}).strict().refine((b) => !b.startsAt || !b.endsAt || b.endsAt > b.startsAt, "تاريخ الانتهاء قبل تاريخ البدء");

/** The published services by code; a banner may open nothing else. */
async function published(codes) {
  const where = { code: { in: codes }, active: true };
  const [services, visaTypes] = await Promise.all([prisma.service.findMany({ where, select: { code: true, name: true, category: true } }), prisma.visaType.findMany({ where, select: { code: true, name: true, category: true } })]);
  return new Map([...services.map((s) => [s.code, { ...s, visa: false }]), ...visaTypes.map((v) => [v.code, { ...v, visa: true }])]);
}
export async function publicBanners(now = new Date()) {
  const rows = await prisma.homepageBanner.findMany({ where: { visible: true, AND: [{ OR: [{ startsAt: null }, { startsAt: { lte: now } }] }, { OR: [{ endsAt: null }, { endsAt: { gt: now } }] }] }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], take: 20 });
  const open = await published(rows.map((b) => b.serviceCode));
  return rows.filter((b) => open.has(b.serviceCode)).slice(0, 5).map(({ id, title, description, serviceCode, imageKey, updatedAt }) => ({ id, title, description, serviceCode, category: open.get(serviceCode).category, imageKey, version: updatedAt.getTime() }));
}

export function mountBanners(router, { upload }) {
  const guard = requireRole("SUPER_ADMIN", "ADMIN", "CONTENT_MANAGER");
  const run = (work) => async (req, res, next) => { try { await work(req, res); } catch (error) { next(error); } };
  const missing = (res) => res.status(404).json({ success: false, message: "اللافتة غير موجودة" });
  const save = (id) => run(async (req, res) => {
    const parsed = body.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ success: false, message: parsed.error.issues[0].message });
    if (!(await published([parsed.data.serviceCode])).size) return res.status(400).json({ success: false, message: "اختر خدمة منشورة." });
    const before = id ? await prisma.homepageBanner.findUnique({ where: { id: req.params.id } }) : null;
    if (id && !before) return missing(res);
    const banner = id ? await prisma.homepageBanner.update({ where: { id: before.id }, data: parsed.data }) : await prisma.homepageBanner.create({ data: parsed.data });
    logActivity({ userId: req.user.id, action: id ? "HOMEPAGE_BANNER_UPDATED" : "HOMEPAGE_BANNER_CREATED", entity: "HomepageBanner", entityId: banner.id, req, oldValue: before, newValue: banner });
    return res.status(id ? 200 : 201).json({ success: true, data: banner });
  });
  router.get("/banners", guard, run(async (_req, res) => {
    const rows = await prisma.homepageBanner.findMany({ orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] });
    const [services, visaTypes, shown] = await Promise.all([prisma.service.findMany({ where: { active: true }, select: { code: true, name: true }, orderBy: { name: "asc" } }), prisma.visaType.findMany({ where: { active: true }, select: { code: true, name: true }, orderBy: { name: "asc" } }), publicBanners()]);
    res.json({ success: true, data: { banners: rows.map((b) => ({ ...b, shown: shown.some((s) => s.id === b.id) })), services: [...new Map([...services, ...visaTypes].map((s) => [s.code, s])).values()] } });
  }));
  router.post("/banners", guard, save(false));
  router.put("/banners/:id", guard, save(true));
  router.delete("/banners/:id", guard, run(async (req, res) => {
    const before = await prisma.homepageBanner.findUnique({ where: { id: req.params.id } });
    if (!before) return missing(res);
    await prisma.homepageBanner.delete({ where: { id: before.id } });
    logActivity({ userId: req.user.id, action: "HOMEPAGE_BANNER_DELETED", entity: "HomepageBanner", entityId: before.id, req, oldValue: before });
    return res.json({ success: true });
  }));
  router.post("/banners/:id/image", guard, upload, run(async (req, res) => {
    if (!req.file) return res.status(400).json({ success: false, message: "اختر صورة" });
    // Checked before the file is stored: no orphaned upload.
    if (!(await prisma.homepageBanner.findUnique({ where: { id: req.params.id }, select: { id: true } }))) return missing(res);
    const imageKey = `homepage-banner-${req.params.id}`;
    await upsertSiteAsset(imageKey, req.file, req);
    return res.json({ success: true, data: await prisma.homepageBanner.update({ where: { id: req.params.id }, data: { imageKey } }) });
  }));
}
