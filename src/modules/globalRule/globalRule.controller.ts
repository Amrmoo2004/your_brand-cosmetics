import { Router } from "express";
import { protect, restrictTo } from "../../middlewares/auth.middleware.js";
import { globalRuleService } from "./globalRule.services.js";

const router = Router();

router.get("/", protect, globalRuleService.getAll);
router.post("/", protect, restrictTo("admin"), globalRuleService.create);
router.patch("/:id", protect, restrictTo("admin"), globalRuleService.update);
router.delete("/:id", protect, restrictTo("admin"), globalRuleService.remove);

export default router;
