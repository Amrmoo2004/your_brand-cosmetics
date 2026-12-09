import { Request, Response, NextFunction } from "express";
import { formulaTemplateModel } from "../DB/models/formulaTemplate.model.js";
import { userModel } from "../DB/models/user.model.js";
import { BadRequestException } from "../../utilites/response/response.js";
import { stripUndefined } from "../../utilites/helpers/stripUndefined.js";
import { hasActivePaidSubscription } from "../../middlewares/subscription.middleware.js";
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

    res.status(201).json({
      message: "Formula Template created successfully",
      template,
    });
  };

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const userRole = (req as any).user.role;
    const userId = (req as any).user._id;

    let filter = {};

    // If user is not admin:
    // - Paid subscribers see templates from their purchased packages
    // - Free-trial users see ONLY the single designated trial template
    if (userRole !== "admin") {
      const user = await userModel.findById(userId).lean();
      if (hasActivePaidSubscription(user)) {
        const purchasedPackages = user?.purchasedPackages || [];
        filter = { packageId: { $in: purchasedPackages }, activeStatus: true };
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
      }
    }

    const templates = await formulaTemplateModel
      .find(filter)
      .populate("packageId", "name")
      .populate("phases.phaseId", "name code description assignedCategories")
      .populate("phases.allowedCategories.categoryId", "name code iconEnum description")
      .populate("phases.ingredients.ingredientId", "commercialName inciName supplier internalCode categoryId usageGuidelines")
      .lean();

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

    const template = await formulaTemplateModel
      .findById(id)
      .populate("packageId", "name")
      .populate("phases.phaseId", "name code description assignedCategories")
      .populate("phases.allowedCategories.categoryId", "name code iconEnum description")
      .populate("phases.ingredients.ingredientId", "commercialName inciName supplier internalCode categoryId usageGuidelines")
      .lean();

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

    res.status(200).json({
      message: "Formula Template deleted successfully",
    });
  };
}

export const formulaTemplateService = new FormulaTemplateService();
