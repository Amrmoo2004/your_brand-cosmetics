import mongoose, { Document, Schema } from "mongoose";
import {
  RULE_SEVERITY_OPTIONS,
  RULE_TYPE_OPTIONS,
  type RuleSeverity,
  type RuleType,
} from "./formulaTemplate.model.js";

export const GLOBAL_RULE_SCOPES = [
  "ALL",
  "AQUEOUS_CLEAR",
  "FOAMING_WASH",
  "ANHYDROUS",
  "EMULSION",
  "WATER_CONTAINING",
  "CLINICAL_PEEL",
  "Skincare",
  "Haircare",
  "Organic",
  "Makeup",
] as const;

export const PACKAGE_SCOPE_REGEX = /^PACKAGE:[a-fA-F0-9]{24}$/;

export function isValidGlobalRuleScope(val: string): boolean {
  return (
    (GLOBAL_RULE_SCOPES as readonly string[]).includes(val) ||
    PACKAGE_SCOPE_REGEX.test(val)
  );
}

export type GlobalRuleScope = (typeof GLOBAL_RULE_SCOPES)[number] | `PACKAGE:${string}`;

export interface IGlobalRule extends Document {
  name: string;
  scopeCategory: GlobalRuleScope;
  ruleType: RuleType;
  conditionCategory: mongoose.Types.ObjectId;
  requiredCategory?: mongoose.Types.ObjectId;
  alternativeRequiredCategory?: mongoose.Types.ObjectId;
  restrictedCategory?: mongoose.Types.ObjectId;
  requiredPhaseName?: string;
  errorMessage: string;
  severity: RuleSeverity;
  activeStatus: boolean;
  createdBy: mongoose.Types.ObjectId;
}

const globalRuleSchema = new Schema<IGlobalRule>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    scopeCategory: {
      type: String,
      default: "ALL",
      validate: {
        validator: (v: string) => isValidGlobalRuleScope(v),
        message: "Invalid scopeCategory (must be a valid scope or PACKAGE:<packageId>)",
      },
    },
    ruleType: {
      type: String,
      enum: RULE_TYPE_OPTIONS,
      required: true,
    },
    conditionCategory: {
      type: Schema.Types.ObjectId,
      ref: "IngredientCategory",
      required: true,
    },
    requiredCategory: {
      type: Schema.Types.ObjectId,
      ref: "IngredientCategory",
    },
    alternativeRequiredCategory: {
      type: Schema.Types.ObjectId,
      ref: "IngredientCategory",
    },
    restrictedCategory: {
      type: Schema.Types.ObjectId,
      ref: "IngredientCategory",
    },
    requiredPhaseName: {
      type: String,
      trim: true,
    },
    errorMessage: {
      type: String,
      required: true,
      trim: true,
    },
    severity: {
      type: String,
      enum: RULE_SEVERITY_OPTIONS,
      default: "error",
    },
    activeStatus: {
      type: Boolean,
      default: true,
    },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
  },
  {
    timestamps: true,
  }
);

globalRuleSchema.index({ activeStatus: 1, scopeCategory: 1 });
globalRuleSchema.index({ createdAt: -1 });

export const globalRuleModel = mongoose.model<IGlobalRule>(
  "GlobalRule",
  globalRuleSchema
);
