// «المسافرون المحفوظون»: kept only when a signed-in customer asks, read and
// deleted only by that customer. Off (available: false) until the server has
// its own encryption key. Nothing here writes a name or a number to a log.
import { z } from "zod";
import prisma from "../../config/database.js";
import { readKey, seal, unseal } from "../../utils/seal.js";
import { parseDateOnly, todayInKhartoum } from "../egypt-clearance/egypt-approval-rules.js";

const MAX = 20;
const keyOf = () => readKey(process.env.SAVED_TRAVELERS_KEY);
const date = z.string().refine((v) => v === "" || Boolean(parseDateOnly(v)), "تاريخ غير صالح").optional().default("");
const body = z.object({
  fullName: z.string().trim().min(2, "اكتب الاسم كما في الجواز").max(120), nationality: z.string().trim().max(60).optional().default(""),
  passportNo: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{5,15}$/, "رقم الجواز من 5 إلى 15 حرفًا ورقمًا").or(z.literal("")).optional().default(""), birthDate: date, passportExpiry: date,
  consent: z.literal(true, { error: "وافق على حفظ البيانات أولًا." }),
}).strict();

const view = (row, key) => {
  const secret = unseal(row.sealed, key, row.customerId);
  return { id: row.id, fullName: row.fullName, nationality: row.nationality || "", passportNo: secret?.passportNo || "", birthDate: secret?.birthDate || "", passportExpiry: secret?.passportExpiry || "", expired: Boolean(secret?.passportExpiry && secret.passportExpiry < todayInKhartoum()), consentAt: row.consentAt };
};
const OFF = { status: 503, body: { success: false, code: "SAVED_TRAVELERS_OFF", message: "حفظ المسافرين غير متاح الآن." } };
const mine = (customerId) => prisma.savedTraveler.findMany({ where: { customerId }, orderBy: { createdAt: "asc" } });

export function mountSavedTravelers(router) {
  const handle = (work) => async (req, res, next) => {
    try {
      const key = keyOf();
      const { status = 200, body: payload } = await work(req, key);
      res.status(status).set("Cache-Control", "private, no-store").json(payload);
    } catch (error) { next(error); }
  };
  router.get("/saved-travelers", handle(async (req, key) => ({ body: { success: true, data: { available: Boolean(key), travelers: key ? (await mine(req.customer.id)).map((row) => view(row, key)) : [] } } })));
  router.post("/saved-travelers", handle(async (req, key) => {
    if (!key) return OFF;
    const parsed = body.safeParse(req.body || {});
    if (!parsed.success) return { status: 400, body: { success: false, message: parsed.error.issues[0].message } };
    const { fullName, nationality, passportNo, birthDate, passportExpiry } = parsed.data;
    const customerId = req.customer.id;
    return prisma.$transaction(async (tx) => {
      // One writer per customer: the same person is never kept twice.
      await tx.$queryRaw`SELECT id FROM "Customer" WHERE id = ${customerId} FOR UPDATE`;
      const rows = await tx.savedTraveler.findMany({ where: { customerId } });
      const same = rows.find((row) => (passportNo ? view(row, key).passportNo === passportNo : row.fullName === fullName));
      const data = { fullName, nationality: nationality || null, sealed: seal({ passportNo, birthDate, passportExpiry }, key, customerId), consentAt: new Date() };
      if (!same && rows.length >= MAX) return { status: 409, body: { success: false, message: `يمكنك حفظ ${MAX} مسافرًا كحد أقصى. احذف من لم تعد تحتاجه.` } };
      const row = same ? await tx.savedTraveler.update({ where: { id: same.id }, data }) : await tx.savedTraveler.create({ data: { ...data, customerId } });
      return { status: same ? 200 : 201, body: { success: true, data: view(row, key) } };
    });
  }));
  // Deleting works without the key too: a customer can always withdraw.
  router.delete("/saved-travelers/:id", handle(async (req) => {
    const { count } = await prisma.savedTraveler.deleteMany({ where: { id: req.params.id, customerId: req.customer.id } });
    return count ? { body: { success: true } } : { status: 404, body: { success: false, message: "المسافر غير موجود" } };
  }));
}
