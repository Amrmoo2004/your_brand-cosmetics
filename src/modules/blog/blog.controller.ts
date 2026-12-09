import { Router } from "express";
import { blogService } from "./blog.services.js";
import { protect, restrictTo } from "../../middlewares/auth.middleware.js";

const router = Router();

// Public routes (drafts are automatically hidden unless requester is an authenticated admin)
router.get("/", blogService.getAll);
router.get("/:id", blogService.getById);

// Admin-only routes
router.post("/", protect, restrictTo("admin"), blogService.create);
router.patch("/:id", protect, restrictTo("admin"), blogService.update);
router.delete("/:id", protect, restrictTo("admin"), blogService.delete);

export default router;
