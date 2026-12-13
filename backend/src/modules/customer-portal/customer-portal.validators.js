import { z } from "zod";

export const createSelfOrderSchema = z.object({
  serviceId: z.string().min(1, "الخدمة مطلوبة"),
  visaTypeId: z.string().min(1).optional().nullable(),
  quantity: z.coerce.number().int().min(1).max(20).default(1),
  couponCode: z.string().trim().min(1).optional().nullable(),
  // Optional at parsing time so old QUOTE submissions still get the intake
  // refusal. FIXED creation requires all three in the transactional service.
  submissionKey: z.string().uuid().optional(),
  acceptedTotal: z.number().positive().finite().optional(),
  acceptedCurrency: z.string().trim().length(3).optional(),
});
