import { Router } from "express";
import { contactService } from "./contact.services.js";
import { protect, restrictTo } from "../../middlewares/auth.middleware.js";

const router = Router();

router.post("/", contactService.submit);
router.get("/", protect, restrictTo("admin"), contactService.getAll);

export default router;
