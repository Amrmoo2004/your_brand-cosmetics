import { Router } from "express";
import { subscriptionPackageService } from "./subscriptionPackage.services.js";
import { validation } from "../../middlewares/validaition.js";
import * as validations from "./subscriptionPackage.validation.js";
import { protect } from "../../middlewares/auth.middleware.js";
import { restrictTo } from "../../middlewares/auth.middleware.js";

const router = Router();

// Admins can create packages
router.post(
  "/",
  protect,
  restrictTo("admin"),
  validation({ body: validations.createPackageSchema }),
  subscriptionPackageService.create
);

// Admin view with full regional prices (Egypt EGP + International USD)
router.get(
  "/admin",
  protect,
  restrictTo("admin"),
  subscriptionPackageService.getAllAdmin
);

// Everyone (including public visitors) can view packages filtered to their region
router.get("/", subscriptionPackageService.getAll);

router.get(
  "/:id",
  validation({ params: validations.packageIdParamSchema }),
  subscriptionPackageService.getById
);

// Admins can update/delete
router.patch(
  "/:id",
  protect,
  restrictTo("admin"),
  validation({
    params: validations.packageIdParamSchema,
    body: validations.updatePackageSchema,
  }),
  subscriptionPackageService.update
);

router.delete(
  "/:id",
  protect,
  restrictTo("admin"),
  validation({ params: validations.packageIdParamSchema }),
  subscriptionPackageService.delete
);

export default router;
