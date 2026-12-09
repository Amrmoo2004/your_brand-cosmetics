import { Router, Request, Response, NextFunction } from "express";
import { protect, restrictTo } from "../../middlewares/auth.middleware.js";
import { formulaModel } from "../DB/models/formula.model.js";
import { ingredientModel } from "../DB/models/ingredient.model.js";
import { mbrModel } from "../DB/models/mbr.model.js";

const router = Router();

router.use(protect, restrictTo("admin"));

const escapeRegex = (str: string) => str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Global search across formulas, ingredients, and MBRs
router.get("/search", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const q = String(req.query.q || "").trim().slice(0, 100);
    const regex = q ? new RegExp(escapeRegex(q), "i") : null;

    const [formulas, ingredients, mbrs] = await Promise.all([
      formulaModel
        .find(regex ? { $or: [{ formulaName: regex }, { category: regex }] } : {})
        .sort({ updatedAt: -1 })
        .limit(10)
        .lean(),
      ingredientModel
        .find(regex ? { $or: [{ commercialName: regex }, { inciName: regex }] } : {})
        .sort({ updatedAt: -1 })
        .limit(10)
        .lean(),
      mbrModel
        .find(regex ? { batchNumber: regex } : {})
        .populate("formulaId", "formulaName category")
        .sort({ updatedAt: -1 })
        .limit(10)
        .lean(),
    ]);

    res.status(200).json({ formulas, ingredients, mbrs });
  } catch (err) {
    next(err);
  }
});

// Live notifications derived from recent DB records
router.get("/notifications", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const [recentFormulas, recentIngredients, recentMbrs] = await Promise.all([
      formulaModel.find().sort({ updatedAt: -1 }).limit(5).lean(),
      ingredientModel.find().sort({ createdAt: -1 }).limit(5).lean(),
      mbrModel.find().populate("formulaId", "formulaName").sort({ updatedAt: -1 }).limit(5).lean(),
    ]);

    const notifications = [
      ...recentFormulas.map((f: any) => ({
        id: `f-${f._id}`,
        type: "formula",
        title: `Formula: ${f.formulaName}`,
        message: `Status: ${f.status || "Draft"} • Category: ${f.category || "—"}`,
        createdAt: f.updatedAt || f.createdAt,
      })),
      ...recentIngredients.map((i: any) => ({
        id: `i-${i._id}`,
        type: "ingredient",
        title: `Ingredient Added: ${i.commercialName}`,
        message: `INCI: ${i.inciName}`,
        createdAt: i.createdAt,
      })),
      ...recentMbrs.map((m: any) => ({
        id: `m-${m._id}`,
        type: "manufacturing",
        title: `Manufacturing Sheet: ${m.batchNumber || m._id}`,
        message: `Status: ${m.status || "Draft"}`,
        createdAt: m.updatedAt || m.createdAt,
      })),
    ].sort(
      (a, b) =>
        new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
    );

    res.status(200).json({ notifications });
  } catch (err) {
    next(err);
  }
});

export default router;
