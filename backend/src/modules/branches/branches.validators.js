import { z } from "zod";

const text = (max) => z.string().trim().max(max).nullable().optional().transform((value) => (value === "" ? null : value));
export const createBranchSchema = z.object({
  code: z.string().trim().min(1).max(80),
  name: z.string().trim().min(2).max(80),
  phone: text(80),
  address: text(300),
  active: z.boolean().optional(),
});

export const updateBranchSchema = createBranchSchema.partial();
