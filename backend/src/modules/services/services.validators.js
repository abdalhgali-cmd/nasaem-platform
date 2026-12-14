import { z } from "zod";
import { ICON_KEYS, SUPPORTED_CURRENCIES } from "../../utils/enums.js";
import { catalogPriceSchema } from "../../utils/priceSchema.js";

const featuresSchema = z.array(z.string().trim().min(1).max(200)).max(20).optional().nullable();
// A calendar day (YYYY-MM-DD); "" clears it.
const dayField = z.union([z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "التاريخ بصيغة YYYY-MM-DD"), z.literal(""), z.null()]).optional();

export const createServiceSchema = z.object({
  code: z.string().min(1, "Service code is required"),
  name: z.string().min(2, "Service name is required"),
  category: z.string().min(2, "Category is required"),
  description: z.string().optional().nullable(),
  basePrice: catalogPriceSchema,
  currency: z.enum(SUPPORTED_CURRENCIES).default("SAR"),
  // Explicit pricing configuration (contact-request-pricing/fixed-price.js):
  // never inferred from basePrice.
  pricingMode: z.enum(["QUOTE", "FIXED"]).optional(),
  priceUnit: z.enum(["PER_REQUEST", "PER_TRAVELER"]).optional(),
  paymentAfterDocumentReview: z.coerce.boolean().optional(),
  active: z.coerce.boolean().optional(),
  sortOrder: z.coerce.number().int().optional(),
  iconKey: z.enum(ICON_KEYS).optional().nullable(),
  motionEnabled: z.coerce.boolean().optional(),
  features: featuresSchema,
  processingTime: z.string().trim().max(100).optional().nullable(),
  // Umrah package details and seats (services.service.js packageDetails).
  durationDays: z.coerce.number().int().min(1).max(120).optional().nullable(),
  departureDate: dayField,
  returnDate: dayField,
  terms: z.string().trim().max(2000).optional().nullable(),
  seatsTotal: z.union([z.coerce.number().int().min(0).max(100000), z.null()]).optional(),
});

// PATCH must not apply creation defaults to omitted fields (Zod 4).
export const updateServiceSchema = createServiceSchema.partial().extend({
  currency: createServiceSchema.shape.currency.removeDefault().optional(),
});

export const reorderServicesSchema = z.object({
  order: z.array(z.string().min(1)).min(1),
});
