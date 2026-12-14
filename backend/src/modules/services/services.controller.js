import { createServiceSchema, reorderServicesSchema, updateServiceSchema } from "./services.validators.js";
import {
  createService,
  deleteService,
  getServiceById,
  listPublicCatalog,
  listPublicPackages,
  listServices,
  reorderServices,
  setServiceImageKey,
  setServiceMediaKey,
  updateService,
} from "./services.service.js";
import {
  serviceHeroImageKey,
  serviceHeroImageMobileKey,
  serviceImageKey,
  serviceMotionVideoKey,
} from "./services.constants.js";
import { upsertSiteAsset } from "../site-assets/site-assets.service.js";
import { logActivity } from "../../utils/activityLog.js";
import { parsePagination } from "../../utils/pagination.js";
import { VISA_TYPE_CATEGORIES } from "../../utils/enums.js";
import prisma from "../../config/database.js";
import { pricingConfigError } from "../contact-request-pricing/fixed-price.js";

export async function getPublicPackages(req, res, next) {
  try {
    const packages = await listPublicPackages();
    return res.status(200).json({ success: true, data: packages });
  } catch (error) {
    next(error);
  }
}

export async function getPublicCatalog(req, res, next) {
  try {
    // Optional ?visaCategory= narrows visaTypes to one public section
    // (INTERNATIONAL/UMRAH/FAMILY_VISIT/OTHER) server-side. An unrecognized
    // value is ignored (falls back to the unfiltered catalog) rather than
    // erroring, since this is a read-only convenience param.
    const visaCategory = VISA_TYPE_CATEGORIES.includes(req.query.visaCategory) ? req.query.visaCategory : undefined;
    const { services, visaTypes } = await listPublicCatalog({ visaCategory });

    return res.status(200).json({
      success: true,
      data: { services, visaTypes },
    });
  } catch (error) {
    next(error);
  }
}

export async function getServices(req, res, next) {
  try {
    const { data, meta } = await listServices(parsePagination(req.query));

    return res.status(200).json({
      success: true,
      data,
      meta,
    });
  } catch (error) {
    next(error);
  }
}

export async function getService(req, res, next) {
  try {
    const { id } = req.params;
    const service = await getServiceById(id);

    if (!service) {
      return res.status(404).json({
        success: false,
        message: "Service not found",
      });
    }

    return res.status(200).json({
      success: true,
      data: service,
    });
  } catch (error) {
    next(error);
  }
}

export async function storeService(req, res, next) {
  try {
    const parsed = createServiceSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: "Validation failed",
        errors: parsed.error.flatten(),
      });
    }

    const pricingError = pricingConfigError(parsed.data);
    if (pricingError) return res.status(400).json({ success: false, code: "INVALID_PRICING", message: pricingError });
    if (parsed.data.departureDate && parsed.data.returnDate && parsed.data.returnDate < parsed.data.departureDate) {
      return res.status(400).json({ success: false, code: "INVALID_PACKAGE_DETAILS", message: "تاريخ العودة قبل تاريخ المغادرة." });
    }
    const service = await createService(parsed.data);
    logActivity({ userId: req.user?.id, action: "SERVICE_CREATED", entity: "Service", entityId: service.id, req, newValue: service });

    return res.status(201).json({
      success: true,
      message: "Service created successfully",
      data: service,
    });
  } catch (error) {
    next(error);
  }
}

export async function patchService(req, res, next) {
  try {
    const { id } = req.params;
    const parsed = updateServiceSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: "Validation failed",
        errors: parsed.error.flatten(),
      });
    }

    const before = await getServiceById(id);
    const service = await updateService(id, parsed.data);

    if (!service) {
      return res.status(404).json({
        success: false,
        message: "Service not found",
      });
    }
    if (service.error === "INVALID_PRICING") return res.status(400).json({ success: false, code: "INVALID_PRICING", message: service.message });
    if (service.error === "INVALID_PACKAGE_DETAILS") return res.status(400).json({ success: false, code: "INVALID_PACKAGE_DETAILS", message: service.message });
    if (service.error === "CODE_IN_USE") return res.status(409).json({ success: false, code: "CODE_IN_USE", message: "هذا الرمز مستخدم في طلبات أو طلبات مالية قائمة ولا يمكن تغييره. أنشئ عنصرًا جديدًا بالرمز الجديد بدلًا من ذلك." });

    logActivity({ userId: req.user?.id, action: "SERVICE_UPDATED", entity: "Service", entityId: service.id, req, oldValue: before, newValue: service });

    return res.status(200).json({
      success: true,
      message: "Service updated successfully",
      data: service,
    });
  } catch (error) {
    next(error);
  }
}

export async function removeService(req, res, next) {
  try {
    const { id } = req.params;
    const result = await deleteService(id);

    if (!result) {
      return res.status(404).json({
        success: false,
        message: "Service not found",
      });
    }

    const { service, previous, deactivated } = result;
    logActivity({ userId: req.user?.id, action: deactivated ? "SERVICE_DEACTIVATED" : "SERVICE_DELETED", entity: "Service", entityId: service.id, req, oldValue: previous, ...(deactivated ? { newValue: service } : {}) });

    return res.status(200).json({
      success: true,
      deactivated,
      message: deactivated ? "الخدمة مستخدمة في طلبات قائمة، لذلك تم تعطيلها بدل حذفها." : "تم حذف الخدمة.",
    });
  } catch (error) {
    next(error);
  }
}

export async function patchReorder(req, res, next) {
  try {
    const parsed = reorderServicesSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, message: "Validation failed", errors: parsed.error.flatten() });

    const services = await reorderServices(parsed.data.order);
    if (!services) return res.status(400).json({ success: false, message: "order must contain exactly the ids of existing services" });

    logActivity({ userId: req.user?.id, action: "SERVICES_REORDERED", entity: "Service", entityId: "bulk", req, newValue: { order: parsed.data.order } });
    return res.status(200).json({ success: true, data: services });
  } catch (error) {
    next(error);
  }
}

export async function uploadServiceImage(req, res, next) {
  try {
    if (!req.file) return res.status(400).json({ success: false, message: "No image uploaded" });

    const exists = await prisma.service.findUnique({ where: { id: req.params.id }, select: { id: true } });
    if (!exists) return res.status(404).json({ success: false, message: "Service not found" });

    const key = serviceImageKey(req.params.id);
    // upsertSiteAsset stores the image + logs its own SITE_ASSET_UPDATED
    // activity entry.
    await upsertSiteAsset(key, req.file, req);
    const service = await setServiceImageKey(req.params.id, key);

    return res.status(200).json({ success: true, data: service });
  } catch (error) {
    next(error);
  }
}

// Shared body for the three hero/motion media uploads below — each just
// differs in which SiteAsset key namespace and which Service column it
// writes to. Kept as one factory (mirroring makeRequirementsController's
// pattern elsewhere in this module tree) instead of three near-duplicate
// copies of uploadServiceImage above.
function makeServiceMediaUploadHandler(field, buildKey, { missingMessage = "No file uploaded" } = {}) {
  return async function uploadServiceMedia(req, res, next) {
    try {
      if (!req.file) return res.status(400).json({ success: false, message: missingMessage });

      const exists = await prisma.service.findUnique({ where: { id: req.params.id }, select: { id: true } });
      if (!exists) return res.status(404).json({ success: false, message: "Service not found" });

      const key = buildKey(req.params.id);
      await upsertSiteAsset(key, req.file, req);
      const service = await setServiceMediaKey(req.params.id, field, key);

      return res.status(200).json({ success: true, data: service });
    } catch (error) {
      next(error);
    }
  };
}

export const uploadServiceHeroImage = makeServiceMediaUploadHandler("heroImageKey", serviceHeroImageKey);
export const uploadServiceHeroImageMobile = makeServiceMediaUploadHandler("heroImageMobileKey", serviceHeroImageMobileKey);
export const uploadServiceMotionVideo = makeServiceMediaUploadHandler("motionVideoKey", serviceMotionVideoKey, {
  missingMessage: "No video uploaded",
});
