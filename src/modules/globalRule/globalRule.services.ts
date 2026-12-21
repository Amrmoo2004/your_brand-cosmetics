import { Request, Response, NextFunction } from "express";
import { globalRuleModel } from "../DB/models/globalRule.model.js";
import { BadRequestException } from "../../utilites/response/response.js";
import { stripUndefined } from "../../utilites/helpers/stripUndefined.js";
import { memoryCache } from "../../utilites/cache/memoryCache.js";
import * as validation from "./globalRule.validation.js";

class GlobalRuleService {
  getAll = async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const isAdmin = (req as any).user?.role === "admin";
    const includeInactive = isAdmin && req.query.all === "true";
    const cacheKey = includeInactive ? "globalRules:all" : "globalRules:active";

    const cached = memoryCache.get<any[]>(cacheKey);
    if (cached) {
      res.status(200).json({
        message: "Global compatibility rules retrieved successfully",
        count: cached.length,
        rules: cached,
      });
      return;
    }

    const filter = includeInactive ? {} : { activeStatus: true };
    const rules = await globalRuleModel
      .find(filter)
      .populate("conditionCategory", "name code")
      .populate("requiredCategory", "name code")
      .populate("alternativeRequiredCategory", "name code")
      .populate("restrictedCategory", "name code")
      .sort({ createdAt: -1 })
      .lean();

    memoryCache.set(cacheKey, rules, 5 * 60 * 1000);
    res.status(200).json({
      message: "Global compatibility rules retrieved successfully",
      count: rules.length,
      rules,
    });
  };

  create = async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const data = validation.createGlobalRuleSchema.parse(req.body);
    const userId = (req as any).user._id;

    if (data.ruleType === "REQUIRE_CATEGORY" && !data.requiredCategory) {
      throw new BadRequestException("requiredCategory is required for REQUIRE_CATEGORY rules");
    }
    if (data.ruleType === "RESTRICT_COMBINATION" && !data.restrictedCategory) {
      throw new BadRequestException("restrictedCategory is required for RESTRICT_COMBINATION rules");
    }
    if (data.ruleType === "REQUIRE_PHASE" && !data.requiredPhaseName) {
      throw new BadRequestException("requiredPhaseName is required for REQUIRE_PHASE rules");
    }

    const created = await globalRuleModel.create(
      stripUndefined({ ...data, createdBy: userId }) as any
    );
    const populated = await globalRuleModel
      .findById(created._id)
      .populate("conditionCategory", "name code")
      .populate("requiredCategory", "name code")
      .populate("alternativeRequiredCategory", "name code")
      .populate("restrictedCategory", "name code")
      .lean();

    memoryCache.invalidatePrefix("globalRules:");
    res.status(201).json({
      message: "Global compatibility rule created successfully",
      rule: populated,
    });
  };

  update = async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const { id } = validation.globalRuleIdParamSchema.parse(req.params);
    const data = validation.updateGlobalRuleSchema.parse(req.body);

    const payload: Record<string, any> = stripUndefined(data as any);
    if (payload.alternativeRequiredCategory === "" || payload.alternativeRequiredCategory === null) {
      delete payload.alternativeRequiredCategory;
    }

    const updated = await globalRuleModel
      .findByIdAndUpdate(id, payload, {
        new: true,
        runValidators: true,
      })
      .populate("conditionCategory", "name code")
      .populate("requiredCategory", "name code")
      .populate("alternativeRequiredCategory", "name code")
      .populate("restrictedCategory", "name code")
      .lean();

    if (!updated) {
      throw new BadRequestException("Global compatibility rule not found");
    }

    memoryCache.invalidatePrefix("globalRules:");
    res.status(200).json({
      message: "Global compatibility rule updated successfully",
      rule: updated,
    });
  };

  remove = async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const { id } = validation.globalRuleIdParamSchema.parse(req.params);
    const deleted = await globalRuleModel.findByIdAndDelete(id);
    if (!deleted) {
      throw new BadRequestException("Global compatibility rule not found");
    }
    memoryCache.invalidatePrefix("globalRules:");
    res.status(200).json({
      message: "Global compatibility rule deleted successfully",
    });
  };
}

export const globalRuleService = new GlobalRuleService();
