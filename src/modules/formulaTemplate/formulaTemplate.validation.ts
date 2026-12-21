import { z } from "zod";
import {
  RULE_TYPE_OPTIONS,
  RULE_SEVERITY_OPTIONS,
} from "../DB/models/formulaTemplate.model.js";

const templatePhaseCategorySchema = z.object({
  categoryId: z.string().length(24, "Invalid category ID"),
  minItems: z.number().min(0).optional(),
  maxItems: z.number().min(1).optional(),
  minPercentage: z.number().min(0).max(100).optional(),
  maxPercentage: z.number().min(0).max(100).optional(),
  minPercentagePerItem: z.number().min(0).max(100).optional(),
  maxPercentagePerItem: z.number().min(0).max(100).optional(),
});

const templateIngredientSchema = z.object({
  ingredientId: z.string().length(24, "Invalid ingredient ID"),
  minPercentage: z.number().min(0).max(100).optional(),
  maxPercentage: z.number().min(0).max(100).optional(),
  isRequired: z.boolean().optional().default(false),
  isQsBase: z.boolean().optional().default(false),
}).refine(
  (d) =>
    d.minPercentage === undefined ||
    d.maxPercentage === undefined ||
    d.minPercentage <= d.maxPercentage,
  { message: "Ingredient minPercentage cannot exceed maxPercentage" }
);

const templatePhaseSchema = z.object({
  phaseId: z.string().length(24, "Invalid phase ID").optional(),
  phaseName: z.string().min(1, "Phase name is required"),
  minPercentage: z.number().min(0).max(100).optional(),
  maxPercentage: z.number().min(0).max(100).optional(),
  minItems: z.number().min(0).optional(),
  maxItems: z.number().min(1).optional(),
  allowedCategories: z.array(templatePhaseCategorySchema).optional().default([]),
  ingredients: z.array(templateIngredientSchema).optional().default([]),
}).refine(
  (d) =>
    d.minPercentage === undefined ||
    d.maxPercentage === undefined ||
    d.minPercentage <= d.maxPercentage,
  { message: "Phase minPercentage cannot exceed maxPercentage" }
);

const compatibilityRuleZodSchema = z.object({
  ruleType: z.enum(RULE_TYPE_OPTIONS),
  conditionCategory: z.string().length(24, "Invalid category ID"),
  requiredCategory: z.string().length(24, "Invalid category ID").optional(),
  restrictedCategory: z.string().length(24, "Invalid category ID").optional(),
  requiredPhaseName: z.string().min(1).optional(),
  errorMessage: z.string().min(1, "Error message is required").max(500),
  severity: z.enum(RULE_SEVERITY_OPTIONS).default("error"),
});

export const createTemplateSchema = z.object({
  templateName: z.string().min(2, "Template name is required").max(200),
  category: z.string().min(1, "Category is required").max(100),
  formulaType: z.string().min(2, "Formula type is required").max(100),
  packageId: z.string().length(24, "Invalid package ID"),
  description: z.string().max(2000).optional(),
  targetPhMin: z.number().min(0).max(14).optional(),
  targetPhMax: z.number().min(0).max(14).optional(),
  hasElectrolytes: z.boolean().optional().default(false),
  excludedIngredients: z.array(z.string().length(24, "Invalid ingredient ID")).optional().default([]),
  phases: z.array(templatePhaseSchema).optional().default([]),
  compatibilityRules: z.array(compatibilityRuleZodSchema).optional().default([]),
  methodSteps: z.array(z.string().min(1)).optional().default([]),
  activeStatus: z.boolean().optional().default(true),
  isFreeTrial: z.boolean().optional(),
});

export const updateTemplateSchema = z.object({
  templateName: z.string().min(2, "Template name is required").max(200).optional(),
  category: z.string().min(1, "Category is required").max(100).optional(),
  formulaType: z.string().min(2, "Formula type is required").max(100).optional(),
  packageId: z.string().length(24, "Invalid package ID").optional(),
  description: z.string().max(2000).optional(),
  targetPhMin: z.number().min(0).max(14).optional(),
  targetPhMax: z.number().min(0).max(14).optional(),
  hasElectrolytes: z.boolean().optional(),
  excludedIngredients: z.array(z.string().length(24, "Invalid ingredient ID")).optional(),
  phases: z.array(templatePhaseSchema).optional(),
  compatibilityRules: z.array(compatibilityRuleZodSchema).optional(),
  methodSteps: z.array(z.string().min(1)).optional(),
  activeStatus: z.boolean().optional(),
  isFreeTrial: z.boolean().optional(),
});

export const templateIdParamSchema = z.object({
  id: z.string().length(24, "Invalid template ID"),
});

