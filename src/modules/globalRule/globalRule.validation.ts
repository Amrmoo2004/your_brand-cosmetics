import { z } from "zod";
import {
  RULE_SEVERITY_OPTIONS,
  RULE_TYPE_OPTIONS,
} from "../DB/models/formulaTemplate.model.js";
import { isValidGlobalRuleScope } from "../DB/models/globalRule.model.js";

const scopeCategorySchema = z
  .string()
  .trim()
  .refine(isValidGlobalRuleScope, {
    message: "Invalid scopeCategory (must be a valid scope or PACKAGE:<packageId>)",
  });

export const createGlobalRuleSchema = z.object({
  name: z.string().min(2, "Rule name is required").max(160),
  scopeCategory: scopeCategorySchema.optional().default("ALL"),
  ruleType: z.enum(RULE_TYPE_OPTIONS),
  conditionCategory: z.string().length(24, "Invalid condition category ID"),
  requiredCategory: z.string().length(24, "Invalid required category ID").optional(),
  alternativeRequiredCategory: z
    .string()
    .length(24, "Invalid alternative required category ID")
    .optional(),
  restrictedCategory: z.string().length(24, "Invalid restricted category ID").optional(),
  requiredPhaseName: z.string().min(1).max(100).optional(),
  errorMessage: z.string().min(2, "Error message is required").max(500),
  severity: z.enum(RULE_SEVERITY_OPTIONS).optional().default("error"),
  activeStatus: z.boolean().optional().default(true),
});

export const updateGlobalRuleSchema = z.object({
  name: z.string().min(2).max(160).optional(),
  scopeCategory: scopeCategorySchema.optional(),
  ruleType: z.enum(RULE_TYPE_OPTIONS).optional(),
  conditionCategory: z.string().length(24).optional(),
  requiredCategory: z.string().length(24).optional(),
  alternativeRequiredCategory: z.union([z.string().length(24), z.literal(""), z.null()]).optional(),
  restrictedCategory: z.string().length(24).optional(),
  requiredPhaseName: z.string().min(1).max(100).optional(),
  errorMessage: z.string().min(2).max(500).optional(),
  severity: z.enum(RULE_SEVERITY_OPTIONS).optional(),
  activeStatus: z.boolean().optional(),
});

export const globalRuleIdParamSchema = z.object({
  id: z.string().length(24, "Invalid global rule ID"),
});
