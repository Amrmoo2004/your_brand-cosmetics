import { Router, Request, Response, NextFunction } from "express";
import { protect, restrictTo } from "../../middlewares/auth.middleware.js";
import { formulaModel } from "../DB/models/formula.model.js";
import { formulaTemplateModel } from "../DB/models/formulaTemplate.model.js";
import { ingredientModel } from "../DB/models/ingredient.model.js";
import { mbrModel } from "../DB/models/mbr.model.js";
import { memoryCache } from "../../utilites/cache/memoryCache.js";

const router = Router();

router.use(protect, restrictTo("admin"));

// Fast aggregated dashboard summary using countDocuments + limit(5) + 30s RAM cache
router.get("/summary", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const cached = memoryCache.get<any>("analytics:summary");
    if (cached) {
      res.status(200).json(cached);
      return;
    }
    const [
      formulaCount,
      approvedFormulaCount,
      templateCount,
      ingredientCount,
      mbrCount,
      recentUserFormulas,
      recentTemplates,
      recentIngredients,
      recentMbrs,
    ] = await Promise.all([
      formulaModel.countDocuments(),
      formulaModel.countDocuments({ status: { $regex: /approv/i } }),
      formulaTemplateModel.countDocuments(),
      ingredientModel.countDocuments(),
      mbrModel.countDocuments(),
      formulaModel
        .find()
        .select("formulaName category status createdAt updatedAt")
        .sort({ updatedAt: -1 })
        .limit(5)
        .lean(),
      formulaTemplateModel
        .find()
        .select("templateName category formulaType createdAt updatedAt")
        .sort({ createdAt: -1 })
        .limit(5)
        .lean(),
      ingredientModel
        .find()
        .select("commercialName inciName createdAt")
        .sort({ createdAt: -1 })
        .limit(5)
        .lean(),
      mbrModel
        .find()
        .select("batchNumber status createdAt updatedAt formulaId")
        .populate("formulaId", "formulaName")
        .sort({ updatedAt: -1 })
        .limit(5)
        .lean(),
    ]);

    const recentFormulas = [
      ...recentUserFormulas,
      ...recentTemplates.map((tpl: any) => ({
        ...tpl,
        formulaName: tpl.templateName,
        category: tpl.category || "Skincare",
        isTemplate: true,
      })),
    ].slice(0, 5);

    const notifications = [
      ...recentUserFormulas.map((f: any) => ({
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
    ]
      .sort(
        (a, b) =>
          new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
      )
      .slice(0, 5);

    const approvedRate =
      formulaCount > 0
        ? `${Math.round((approvedFormulaCount / formulaCount) * 100)}%`
        : "0%";

    const summaryPayload = {
      counts: {
        formulas: formulaCount + templateCount,
        ingredients: ingredientCount,
        mbrs: mbrCount,
        approvedRate,
      },
      recentFormulas,
      recentActivity: notifications,
    };
    memoryCache.set("analytics:summary", summaryPayload, 30 * 1000);
    res.status(200).json(summaryPayload);
  } catch (err) {
    next(err);
  }
});

const escapeRegex = (str: string) => str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Global search across formulas, ingredients, and MBRs
router.get("/search", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const q = String(req.query.q || "").trim().slice(0, 100);
    const regex = q ? new RegExp(escapeRegex(q), "i") : null;

    const [formulas, ingredients, mbrs] = await Promise.all([
      formulaModel
        .find(regex ? { $or: [{ formulaName: regex }, { category: regex }] } : {})
        .select("formulaName category status formulaType updatedAt")
        .sort({ updatedAt: -1 })
        .limit(10)
        .lean(),
      ingredientModel
        .find(regex ? { $or: [{ commercialName: regex }, { inciName: regex }] } : {})
        .select("commercialName inciName primaryFunction categoryId updatedAt")
        .sort({ updatedAt: -1 })
        .limit(10)
        .lean(),
      mbrModel
        .find(regex ? { batchNumber: regex } : {})
        .select("mbrCode batchNumber status revision formulaId updatedAt")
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

// Live notifications derived from recent DB records (cached 30s)
router.get("/notifications", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const cached = memoryCache.get<any>("analytics:notifications");
    if (cached) {
      res.status(200).json(cached);
      return;
    }

    const [recentFormulas, recentIngredients, recentMbrs] = await Promise.all([
      formulaModel
        .find()
        .select("formulaName category status createdAt updatedAt")
        .sort({ updatedAt: -1 })
        .limit(5)
        .lean(),
      ingredientModel
        .find()
        .select("commercialName inciName createdAt")
        .sort({ createdAt: -1 })
        .limit(5)
        .lean(),
      mbrModel
        .find()
        .select("batchNumber status formulaId createdAt updatedAt")
        .populate("formulaId", "formulaName")
        .sort({ updatedAt: -1 })
        .limit(5)
        .lean(),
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

    const payload = { notifications };
    memoryCache.set("analytics:notifications", payload, 30 * 1000);
    res.status(200).json(payload);
  } catch (err) {
    next(err);
  }
});

export default router;
