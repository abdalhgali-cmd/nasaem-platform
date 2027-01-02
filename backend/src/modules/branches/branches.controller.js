import { createBranchSchema, updateBranchSchema } from "./branches.validators.js";
import { createBranch, getBranchById, listBranches, updateBranch } from "./branches.service.js";

export async function getBranches(req, res, next) {
  try {
    const branches = await listBranches(req.user.organizationId);

    return res.status(200).json({
      success: true,
      data: branches,
    });
  } catch (error) {
    next(error);
  }
}

export async function getBranch(req, res, next) {
  try {
    const { id } = req.params;
    const branch = await getBranchById(id, req.user.organizationId);

    if (!branch) {
      return res.status(404).json({
        success: false,
        message: "الفرع غير موجود",
      });
    }

    return res.status(200).json({
      success: true,
      data: branch,
    });
  } catch (error) {
    next(error);
  }
}

export async function storeBranch(req, res, next) {
  try {
    const parsed = createBranchSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: "راجع اسم الفرع ورمزه.",
        errors: parsed.error.flatten(),
      });
    }

    const branch = await createBranch(parsed.data, { userId: req.user.id, organizationId: req.user.organizationId });

    return res.status(201).json({
      success: true,
      message: "أُضيف الفرع",
      data: branch,
    });
  } catch (error) {
    next(error);
  }
}

export async function patchBranch(req, res, next) {
  try {
    const { id } = req.params;
    const parsed = updateBranchSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: "راجع اسم الفرع ورمزه.",
        errors: parsed.error.flatten(),
      });
    }

    const branch = await updateBranch(id, parsed.data, { userId: req.user.id, organizationId: req.user.organizationId });

    if (!branch) {
      return res.status(404).json({
        success: false,
        message: "الفرع غير موجود",
      });
    }

    return res.status(200).json({
      success: true,
      message: "حُفظ الفرع",
      data: branch,
    });
  } catch (error) {
    next(error);
  }
}
