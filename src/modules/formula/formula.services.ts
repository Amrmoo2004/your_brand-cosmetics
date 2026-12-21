import { Request, Response, NextFunction } from "express";
import { formulaModel } from "../DB/models/formula.model.js";
import { BadRequestException } from "../../utilites/response/response.js";
import { stripUndefined } from "../../utilites/helpers/stripUndefined.js";
import { calculateBatchWeights } from "../../services/batchCalculation.service.js";
import { validateFormula } from "../../services/autoValidation.service.js";
import { balanceFormulaQS } from "../../services/qsBalancer.service.js";
import * as validation from "./formula.validation.js";

class FormulaService {
  constructor() {}

  private getOwnershipFilter(id: string, req: Request) {
    const userId = (req as any).user._id;
    const userRole = (req as any).user.role;
    return userRole === "admin" ? { _id: id } : { _id: id, createdBy: userId };
  }

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const data = validation.createFormulaSchema.parse(req.body);
    const userId = (req as any).user._id;

    // Require an active paid subscription to create/save formulas (admins exempt)
    if ((req as any).user.role !== "admin") {
      const { userModel } = await import("../DB/models/user.model.js");
      const { hasActivePaidSubscription } = await import(
        "../../middlewares/subscription.middleware.js"
      );
      const user = await userModel
        .findById(userId)
        .select("planStatus subscriptionEndDate purchasedPackages")
        .lean();
      if (!hasActivePaidSubscription(user)) {
        throw new BadRequestException(
          "An active subscription package is required to create and save formulas. Please subscribe to unlock full access."
        );
      }
    }

    let phases = data.phases;
    const hasIngredients = phases.some((p) => p.ingredients && p.ingredients.length > 0);

    if (hasIngredients) {
      // 1. Auto-balance Q.S. (Quantum Satis) for primary solvent or lipid base
      const qsResult = await balanceFormulaQS(phases as any, data.templateId?.toString());
      phases = qsResult.phases as any;

      // 2. Strict Formula Validation
      const checks = await validateFormula(
        {
          targetpHMin: data.targetpHMin,
          targetpHMax: data.targetpHMax,
          phases: phases.map((p) => ({
            phaseName: p.phaseName,
            ingredients: (p.ingredients || []).map((i) => ({
              ingredientId: i.ingredientId.toString(),
              targetPercentage: i.targetPercentage,
            })),
          })),
        },
        data.templateId?.toString()
      );

      const hasErrors = checks.some((c) => c.status === "error");
      const totalCheck = checks.find((c) => c.name === "Total formula equals 100%");
      const isNot100 = totalCheck && totalCheck.status !== "success";

      if (hasErrors || isNot100) {
        const errorDetails = checks
          .filter(
            (c) =>
              c.status === "error" ||
              (c.name === "Total formula equals 100%" && c.status !== "success")
          )
          .map((c) => c.message)
          .join(" | ");

        throw new BadRequestException(
          `Formula validation failed: ${errorDetails || "Ensure total formula is exactly 100% and safety limits are met."}`
        );
      }

      // 3. Calculate Batch Weights
      if (data.targetBatchSize > 0) {
        const batchResult = calculateBatchWeights({
          batchSizeValue: data.targetBatchSize,
          batchSizeUnit: data.measurementUnit,
          phases: phases as any,
        });

        phases = phases.map((phase, i) => ({
          ...phase,
          ingredients: (phase.ingredients || []).map((ing, j) => ({
            ...ing,
            calculatedWeight: batchResult.phases[i]?.ingredients[j]?.calculatedWeight ?? 0,
          })),
        }));
      }
    }

    const formula = await formulaModel.create(
      stripUndefined({ ...data, phases, createdBy: userId }) as any
    );

    res.status(201).json({
      message: "Formula created successfully",
      formula,
    });
  };

  createFromTemplate = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const templateId = String(req.params.templateId || "").trim();
    if (!/^[a-fA-F0-9]{24}$/.test(templateId)) {
      throw new BadRequestException("Invalid template ID");
    }
    const userId = (req as any).user._id;
    const isAdmin = (req as any).user.role === "admin";

    const { formulaTemplateModel } = await import("../DB/models/formulaTemplate.model.js");
    const template = await formulaTemplateModel.findById(templateId).lean();

    if (!template) {
      throw new BadRequestException("Formula Template not found");
    }

    let consumedFreeTrial = false;

    // Access check:
    // - Admins bypass
    // - Active paid subscribers must own the template's package
    // - Non-paid users with an available Free Trial (freeTrialFormulasUsed < 1) can create
    //   1 formula using the designated Free Trial template completely isolated from payment.
    if (!isAdmin) {
      const { userModel } = await import("../DB/models/user.model.js");
      const { hasActivePaidSubscription } = await import(
        "../../middlewares/subscription.middleware.js"
      );
      const { getDesignatedTrialTemplateId } = await import(
        "../formulaTemplate/formulaTemplate.services.js"
      );
      const { memoryCache } = await import("../../utilites/cache/memoryCache.js");

      const user = await userModel
        .findById(userId)
        .select("planStatus subscriptionEndDate purchasedPackages freeTrialFormulasUsed")
        .lean();

      const hasPaid = hasActivePaidSubscription(user);
      const purchasedPackages = user?.purchasedPackages?.map(String) || [];

      if (hasPaid) {
        if (
          template.packageId &&
          !purchasedPackages.includes(String(template.packageId))
        ) {
          throw new BadRequestException(
            "You have not purchased the package containing this template. Please subscribe to unlock it."
          );
        }
      } else {
        const isExpiredPaid =
          user?.planStatus === "expired" ||
          Boolean(
            user?.subscriptionEndDate &&
              new Date() > new Date(user.subscriptionEndDate)
          );
        if (isExpiredPaid) {
          throw new BadRequestException(
            "Your subscription has expired. Please renew your plan to create new formulas."
          );
        }

        const trialId = await getDesignatedTrialTemplateId();
        if (!trialId || String(template._id) !== trialId) {
          throw new BadRequestException(
            "This template requires a paid subscription package. Your free trial applies to the designated Free Trial template."
          );
        }

        // Atomically consume the 1 free trial slot (prevents race-condition abuse)
        const updatedTrialUser = await userModel.findOneAndUpdate(
          {
            _id: userId,
            $or: [
              { freeTrialFormulasUsed: { $lt: 1 } },
              { freeTrialFormulasUsed: { $exists: false } },
            ],
          },
          { $inc: { freeTrialFormulasUsed: 1 } },
          { returnDocument: "after" }
        );

        if (!updatedTrialUser) {
          throw new BadRequestException(
            "You have already used your 1 free trial formula. Please subscribe to a package to create more formulas."
          );
        }

        consumedFreeTrial = true;
        memoryCache.delete(`auth:user:${String(userId)}`);
        memoryCache.delete(`subscription:${String(userId)}`);
      }
    }

    // Parse optional custom name, batch size, and submitted ingredients from FormulaSummary
    const rawName =
      typeof req.body?.name === "string" ? req.body.name.trim().slice(0, 200) : "";
    const parsedBatch = Number(req.body?.batchSize);
    const hasCustomBatch = Number.isFinite(parsedBatch) && parsedBatch > 0;
    const targetBatchSize = hasCustomBatch ? Math.min(parsedBatch, 1_000_000) : 1000;
    const measurementUnit = "g" as const;

    const submittedIngredients = Array.isArray(req.body?.ingredients)
      ? req.body.ingredients
      : [];

    // Group submitted ingredients by phaseId (template phase _id or fallback index)
    const ingByPhaseKey = new Map<
      string,
      { ingredientId: string; targetPercentage: number; calculatedWeight: number }[]
    >();
    for (const item of submittedIngredients) {
      const ingId = String(item?.ingredientId || "").trim();
      if (!/^[a-fA-F0-9]{24}$/.test(ingId)) continue;
      const pct = Number(item?.percentage ?? item?.targetPercentage ?? 0);
      if (!Number.isFinite(pct) || pct < 0 || pct > 100) continue;
      const pKey = String(item?.phaseId || "");
      const weight = Number(((pct / 100) * targetBatchSize).toFixed(3));
      if (!ingByPhaseKey.has(pKey)) ingByPhaseKey.set(pKey, []);
      ingByPhaseKey.get(pKey)!.push({
        ingredientId: ingId,
        targetPercentage: Number(pct.toFixed(4)),
        calculatedWeight: weight,
      });
    }

    // Clone the template phases and attach any submitted ingredients
    const clonedPhases = template.phases.map((p: any, idx: number) => {
      const tplPhaseIdStr = p._id ? String(p._id) : `phase-${idx}`;
      const phaseIngredients =
        ingByPhaseKey.get(tplPhaseIdStr) ||
        ingByPhaseKey.get(`phase-${idx}`) ||
        [];
      return {
        ...(p.phaseId ? { phaseId: p.phaseId } : {}),
        phaseName: p.phaseName,
        ingredients: phaseIngredients,
      };
    });

    const formula = await formulaModel.create(
      stripUndefined({
        formulaName: rawName || `${template.templateName} (My Copy)`,
        category: template.category,
        formulaType: template.formulaType,
        templateId: template._id,
        targetpHMin: template.targetPhMin ?? undefined,
        targetpHMax: template.targetPhMax ?? undefined,
        phases: clonedPhases,
        createdBy: userId,
        status: "Draft",
        targetBatchSize,
        measurementUnit,
      }) as any
    );

    res.status(201).json({
      message: consumedFreeTrial
        ? "Free trial formula saved successfully"
        : "Formula cloned from template successfully",
      isFreeTrial: consumedFreeTrial,
      formula,
    });
  };

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const userId = (req as any).user._id;
    const userRole = (req as any).user.role;
    const filter = userRole === "admin" ? {} : { createdBy: userId };

    const formulas = await formulaModel
      .find(filter)
      .select("formulaName category status formulaType targetBatchSize measurementUnit createdAt updatedAt")
      .sort({ updatedAt: -1 })
      .lean();

    res.status(200).json({
      message: "Formulas retrieved successfully",
      count: formulas.length,
      formulas,
    });
  };

  getById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const { id } = validation.formulaIdParamSchema.parse(req.params);
    const filter = this.getOwnershipFilter(id, req);

    const formula = await formulaModel
      .findOne(filter)
      .populate("templateId", "templateName description methodSteps")
      .populate("phases.phaseId", "name code description")
      .populate("phases.ingredients.ingredientId", "commercialName inciName internalCode categoryId usageGuidelines")
      .lean();

    if (!formula) {
      throw new BadRequestException("Formula not found or you do not have permission");
    }

    res.status(200).json({
      message: "Formula retrieved successfully",
      formula,
    });
  };

  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const { id } = validation.formulaIdParamSchema.parse(req.params);
    const data = validation.updateFormulaSchema.parse(req.body);
    const filter = this.getOwnershipFilter(id, req);

    const existing = await formulaModel.findOne(filter);
    if (!existing) {
      throw new BadRequestException("Formula not found or you do not have permission");
    }

    // Prevent non-admin users from tampering with templateId to bypass package/template rules
    if ((req as any).user?.role !== "admin") {
      delete (data as any).templateId;
    }

    let phases = data.phases;

    if (phases && phases.length > 0) {
      const hasIngredients = phases.some(
        (p) => p.ingredients && p.ingredients.length > 0
      );

      if (hasIngredients) {
        // 1. Auto-balance Q.S. (Quantum Satis) for primary solvent or lipid base
        const qsResult = await balanceFormulaQS(phases as any, existing.templateId?.toString());
        phases = qsResult.phases as any;

        // 2. Strict Formula Validation
        const checks = await validateFormula(
          {
            targetpHMin: data.targetpHMin ?? existing.targetpHMin,
            targetpHMax: data.targetpHMax ?? existing.targetpHMax,
            phases: (phases || []).map((p) => ({
              phaseName: p.phaseName,
              ingredients: (p.ingredients || []).map((i) => ({
                ingredientId: i.ingredientId.toString(),
                targetPercentage: i.targetPercentage,
              })),
            })),
          },
          existing.templateId?.toString()
        );

        const hasErrors = checks.some((c) => c.status === "error");
        const totalCheck = checks.find((c) => c.name === "Total formula equals 100%");
        const isNot100 = totalCheck && totalCheck.status !== "success";

        if (hasErrors || isNot100) {
          const errorDetails = checks
            .filter(
              (c) =>
                c.status === "error" ||
                (c.name === "Total formula equals 100%" && c.status !== "success")
            )
            .map((c) => c.message)
            .join(" | ");

          throw new BadRequestException(
            `Formula validation failed: ${errorDetails || "Ensure total formula is exactly 100% and safety limits are met."}`
          );
        }

        // 3. Recalculate weights if phases or batch size changed
        const batchSize = data.targetBatchSize ?? existing.targetBatchSize;
        const unit = data.measurementUnit ?? existing.measurementUnit;

        const batchResult = calculateBatchWeights({
          batchSizeValue: batchSize,
          batchSizeUnit: unit,
          phases: phases as any,
        });

        phases = (phases || []).map((phase, i) => ({
          ...phase,
          ingredients: (phase.ingredients || []).map((ing, j) => ({
            ...ing,
            calculatedWeight: batchResult.phases[i]?.ingredients[j]?.calculatedWeight ?? 0,
          })),
        })) as any;
      }
    } else if (
      (data.targetBatchSize != null || data.measurementUnit != null) &&
      existing.phases.length > 0
    ) {
      const batchSize = data.targetBatchSize ?? existing.targetBatchSize;
      const unit = data.measurementUnit ?? existing.measurementUnit;

      const batchResult = calculateBatchWeights({
        batchSizeValue: batchSize,
        batchSizeUnit: unit,
        phases: existing.phases as any,
      });

      phases = existing.phases.map((phase, i) => ({
        ...(phase.phaseId ? { phaseId: phase.phaseId.toString() } : {}),
        phaseName: phase.phaseName,
        ingredients: phase.ingredients.map((ing, j) => ({
          ingredientId: ing.ingredientId.toString(),
          targetPercentage: ing.targetPercentage,
          calculatedWeight: batchResult.phases[i]?.ingredients[j]?.calculatedWeight ?? 0,
        })),
      })) as any;
    }

    const updatePayload = stripUndefined({
      ...data,
      ...(phases !== undefined ? { phases } : {}),
    } as any);

    const formula = await formulaModel.findOneAndUpdate(
      filter,
      updatePayload,
      { new: true, runValidators: true }
    );

    res.status(200).json({
      message: "Formula updated successfully",
      formula,
    });
  };

  updateStatus = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const { id } = validation.formulaIdParamSchema.parse(req.params);
    const { status } = validation.updateFormulaStatusSchema.parse(req.body);
    const filter = this.getOwnershipFilter(id, req);

    const existing = await formulaModel.findOne(filter);
    if (!existing) {
      throw new BadRequestException("Formula not found or you do not have permission");
    }

    // Prevent marking incomplete/invalid formulas as Approved via direct API tampering
    if (status === "Approved") {
      const hasIngredients = existing.phases.some(
        (p) => Array.isArray(p.ingredients) && p.ingredients.length > 0
      );
      if (!hasIngredients) {
        throw new BadRequestException("Cannot approve an empty formula with no ingredients");
      }

      const checks = await validateFormula(
        {
          targetpHMin: existing.targetpHMin ?? undefined,
          targetpHMax: existing.targetpHMax ?? undefined,
          phases: existing.phases.map((p) => ({
            phaseName: p.phaseName,
            ingredients: (p.ingredients || []).map((i) => ({
              ingredientId: i.ingredientId.toString(),
              targetPercentage: i.targetPercentage,
            })),
          })),
        },
        existing.templateId?.toString()
      );

      const hasErrors = checks.some((c) => c.status === "error");
      const totalCheck = checks.find((c) => c.name === "Total formula equals 100%");
      if (hasErrors || (totalCheck && totalCheck.status !== "success")) {
        throw new BadRequestException(
          "Formula cannot be marked Approved while it has validation errors or does not total 100%"
        );
      }
    }

    existing.status = status;
    await existing.save();

    res.status(200).json({
      message: "Formula status updated successfully",
      formula: existing,
    });
  };

  validate = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const { id } = validation.formulaIdParamSchema.parse(req.params);
    const filter = this.getOwnershipFilter(id, req);

    const formula = await formulaModel.findOne(filter).lean();
    if (!formula) {
      throw new BadRequestException("Formula not found or you do not have permission");
    }

    const checks = await validateFormula(
      {
        targetpHMin: formula.targetpHMin ?? undefined,
        targetpHMax: formula.targetpHMax ?? undefined,
        phases: formula.phases.map((p) => ({
          phaseName: p.phaseName,
          ingredients: (p.ingredients || []).map((i) => ({
            ingredientId: i.ingredientId.toString(),
            targetPercentage: i.targetPercentage,
          })),
        })),
      },
      formula.templateId?.toString()
    );

    res.status(200).json({
      message: "Validation completed",
      checks,
    });
  };

  delete = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const { id } = validation.formulaIdParamSchema.parse(req.params);
    const filter = this.getOwnershipFilter(id, req);

    const formula = await formulaModel.findOneAndDelete(filter);
    if (!formula) {
      throw new BadRequestException("Formula not found or you do not have permission");
    }

    res.status(200).json({
      message: "Formula deleted successfully",
    });
  };
}

export const formulaService = new FormulaService();
