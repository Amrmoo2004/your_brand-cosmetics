import { Request, Response, NextFunction } from "express";
import mongoose from "mongoose";
import { formulaTemplateModel } from "../DB/models/formulaTemplate.model.js";
import { userModel } from "../DB/models/user.model.js";
import { BadRequestException } from "../../utilites/response/response.js";
import { stripUndefined } from "../../utilites/helpers/stripUndefined.js";
import { hasActivePaidSubscription } from "../../middlewares/subscription.middleware.js";
import { memoryCache } from "../../utilites/cache/memoryCache.js";
import { importTemplatesFromJson } from "../../services/templateJsonImport.service.js";
import * as validation from "./formulaTemplate.validation.js";

/**
 * Returns the single designated Free Trial template ID shared by all trial users:
 * prefers a template marked `isFreeTrial: true`, otherwise falls back to the first active template.
 */
export async function getDesignatedTrialTemplateId(): Promise<string | null> {
  const flagged = await formulaTemplateModel
    .findOne({ activeStatus: true, isFreeTrial: true })
    .select("_id")
    .lean();
  if (flagged?._id) return String(flagged._id);

  const firstActive = await formulaTemplateModel
    .findOne({ activeStatus: true })
    .sort({ createdAt: 1 })
    .select("_id")
    .lean();
  return firstActive?._id ? String(firstActive._id) : null;
}

class FormulaTemplateService {
  constructor() {}

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const data = validation.createTemplateSchema.parse(req.body);
    const userId = (req as any).user._id;

    if (data.isFreeTrial) {
      await formulaTemplateModel.updateMany({}, { isFreeTrial: false });
    }

    const template = await formulaTemplateModel.create(
      stripUndefined({ ...data, createdBy: userId }) as any
    );
    memoryCache.invalidatePrefix("templates:");
    memoryCache.invalidatePrefix("packages:");

    res.status(201).json({
      message: "Formula Template created successfully",
      template,
    });
  };

  importJson = async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const userId = (req as any).user._id;
    const dryRun = Boolean(req.body?.dryRun);
    const overridePackageId =
      typeof req.body?.overridePackageId === "string" && req.body.overridePackageId.length === 24
        ? req.body.overridePackageId
        : undefined;
    const payload = req.body?.data ?? req.body;

    const result = await importTemplatesFromJson({
      payload,
      dryRun,
      overridePackageId,
      createdBy: userId,
    });

    if (!dryRun) {
      memoryCache.invalidatePrefix("templates:");
      memoryCache.invalidatePrefix("packages:");
    }

    res.status(dryRun ? 200 : 201).json({
      message: dryRun
        ? `Dry-run validated ${result.totalTemplates} template(s)`
        : `Successfully imported ${result.totalTemplates} template(s) into MongoDB`,
      ...result,
    });
  };

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const userRole = (req as any).user.role;
    const userId = (req as any).user._id;
    const isFull = req.query.full === "true";

    let filter: Record<string, any> = {};
    let cacheKey = `templates:list:admin:${isFull ? "full" : "lite"}`;

    // If user is not admin:
    // - Paid subscribers see templates from their purchased packages
    // - Free-trial users see ONLY the single designated trial template
    if (userRole !== "admin") {
      const user = await userModel.findById(userId).select("planStatus subscriptionEndDate purchasedPackages").lean();
      if (hasActivePaidSubscription(user)) {
        const purchasedPackages = (user?.purchasedPackages || []).map(String).sort();
        filter = { packageId: { $in: purchasedPackages }, activeStatus: true };
        cacheKey = `templates:list:pkgs:${purchasedPackages.join(",")}:${isFull ? "full" : "lite"}`;
      } else {
        const trialId = await getDesignatedTrialTemplateId();
        if (!trialId) {
          res.status(200).json({
            message: "Formula Templates retrieved successfully",
            count: 0,
            templates: [],
          });
          return;
        }
        filter = { _id: trialId, activeStatus: true };
        cacheKey = `templates:list:trial:${trialId}:${isFull ? "full" : "lite"}`;
      }
    }

    const cached = memoryCache.get<any[]>(cacheKey);
    if (cached) {
      res.status(200).json({
        message: "Formula Templates retrieved successfully",
        count: cached.length,
        templates: cached,
      });
      return;
    }

    let templates: any[];
    if (isFull) {
      templates = await formulaTemplateModel
        .find(filter)
        .populate("packageId", "name")
        .populate("excludedIngredients", "commercialName inciName")
        .populate("phases.phaseId", "name code description assignedCategories")
        .populate("phases.allowedCategories.categoryId", "name code iconEnum description")
        .populate("phases.ingredients.ingredientId", "commercialName inciName supplier internalCode categoryId technicalDescription usageGuidelines chemistry")
        .lean();
    } else {
      // Cast string ObjectIds for aggregate $match
      const aggMatch: Record<string, any> = { ...filter };
      if (aggMatch._id && typeof aggMatch._id === "string") {
        aggMatch._id = new mongoose.Types.ObjectId(aggMatch._id);
      }
      if (aggMatch.packageId?.$in && Array.isArray(aggMatch.packageId.$in)) {
        aggMatch.packageId = {
          $in: aggMatch.packageId.$in.map((id: any) =>
            typeof id === "string" ? new mongoose.Types.ObjectId(id) : id
          ),
        };
      }

      // Lightweight summary: compute ingredientCount inside MongoDB so we transfer ~40 KB instead of ~5 MB
      templates = await formulaTemplateModel.aggregate([
        { $match: aggMatch },
        { $sort: { createdAt: -1 } },
        {
          $lookup: {
            from: "subscriptionpackages",
            localField: "packageId",
            foreignField: "_id",
            pipeline: [{ $project: { name: 1 } }],
            as: "_pkg",
          },
        },
        {
          $project: {
            templateName: 1,
            category: 1,
            formulaType: 1,
            description: 1,
            targetPhMin: 1,
            targetPhMax: 1,
            hasElectrolytes: 1,
            excludedIngredients: 1,
            methodSteps: 1,
            activeStatus: 1,
            isFreeTrial: 1,
            createdAt: 1,
            updatedAt: 1,
            packageId: { $ifNull: [{ $arrayElemAt: ["$_pkg", 0] }, "$packageId"] },
            ingredientCount: {
              $sum: {
                $map: {
                  input: { $ifNull: ["$phases", []] },
                  as: "p",
                  in: { $size: { $ifNull: ["$$p.ingredients", []] } },
                },
              },
            },
            phases: {
              $map: {
                input: { $ifNull: ["$phases", []] },
                as: "p",
                in: {
                  _id: "$$p._id",
                  phaseId: "$$p.phaseId",
                  phaseName: "$$p.phaseName",
                  minPercentage: "$$p.minPercentage",
                  maxPercentage: "$$p.maxPercentage",
                  minItems: "$$p.minItems",
                  maxItems: "$$p.maxItems",
                },
              },
            },
          },
        },
      ]);
    }

    memoryCache.set(cacheKey, templates, 5 * 60 * 1000);

    res.status(200).json({
      message: "Formula Templates retrieved successfully",
      count: templates.length,
      templates,
    });
  };

  getById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const { id } = validation.templateIdParamSchema.parse(req.params);
    const userRole = (req as any).user.role;
    const userId = (req as any).user._id;

    const itemCacheKey = `templates:item:${id}`;
    let template = memoryCache.get<any>(itemCacheKey);

    if (!template) {
      template = await formulaTemplateModel
        .findById(id)
        .populate("packageId", "name")
        .populate("excludedIngredients", "commercialName inciName")
        .populate("phases.phaseId", "name code description assignedCategories")
        .populate("phases.allowedCategories.categoryId", "name code iconEnum description")
        .populate("phases.ingredients.ingredientId", "commercialName inciName supplier internalCode categoryId technicalDescription usageGuidelines chemistry")
        .lean();

      if (template) {
        memoryCache.set(itemCacheKey, template, 5 * 60 * 1000);
      }
    }

    if (!template) {
      throw new BadRequestException("Formula Template not found");
    }

    // Check access for regular users
    if (userRole !== "admin") {
      const user = await userModel.findById(userId).lean();
      if (hasActivePaidSubscription(user)) {
        const purchasedPackages = user?.purchasedPackages.map(String) || [];
        if (!purchasedPackages.includes(String((template.packageId as any)?._id || template.packageId))) {
          throw new BadRequestException("You have not purchased access to this template");
        }
      } else {
        const trialId = await getDesignatedTrialTemplateId();
        if (!trialId || String(template._id) !== trialId) {
          throw new BadRequestException("This template requires an active subscription");
        }
      }
    }

    res.status(200).json({
      message: "Formula Template retrieved successfully",
      template,
    });
  };

  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const { id } = validation.templateIdParamSchema.parse(req.params);
    const data = validation.updateTemplateSchema.parse(req.body);

    if (data.isFreeTrial === true) {
      await formulaTemplateModel.updateMany(
        { _id: { $ne: id } },
        { isFreeTrial: false }
      );
    }

    const template = await formulaTemplateModel.findByIdAndUpdate(
      id,
      stripUndefined(data as any),
      { new: true, runValidators: true }
    );

    if (!template) {
      throw new BadRequestException("Formula Template not found");
    }
    memoryCache.invalidatePrefix("templates:");
    memoryCache.invalidatePrefix("packages:");

    res.status(200).json({
      message: "Formula Template updated successfully",
      template,
    });
  };

  delete = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const { id } = validation.templateIdParamSchema.parse(req.params);

    const template = await formulaTemplateModel.findByIdAndDelete(id);
    if (!template) {
      throw new BadRequestException("Formula Template not found");
    }
    memoryCache.invalidatePrefix("templates:");
    memoryCache.invalidatePrefix("packages:");

    res.status(200).json({
      message: "Formula Template deleted successfully",
    });
  };
}

export const formulaTemplateService = new FormulaTemplateService();
