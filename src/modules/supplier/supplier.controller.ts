import { Router } from "express";
import { supplierService } from "./supplier.services.js";
import { protect, restrictTo } from "../../middlewares/auth.middleware.js";

const router = Router();

// Public routes
router.get("/", supplierService.getPublicApproved);
router.post("/apply", supplierService.apply);

// Admin routes
router.get("/admin", protect, restrictTo("admin"), supplierService.getAllAdmin);
router.post("/admin", protect, restrictTo("admin"), supplierService.createAdmin);
router.patch("/:id/status", protect, restrictTo("admin"), supplierService.review);
router.patch("/:id", protect, restrictTo("admin"), supplierService.update);
router.delete("/:id", protect, restrictTo("admin"), supplierService.remove);

export default router;
