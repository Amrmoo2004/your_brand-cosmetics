import dotenv from "dotenv";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import mongoose from "mongoose";
import {
  ingredientCategoryModel,
  type CategoryIcon,
} from "./modules/DB/models/ingredientCategory.model.js";
import { phaseModel } from "./modules/DB/models/phase.model.js";
import {
  ingredientModel,
  type Certification,
  type OriginSource,
  type Solubility,
} from "./modules/DB/models/ingredient.model.js";
import {
  formulaTemplateModel,
  type RuleSeverity,
  type RuleType,
} from "./modules/DB/models/formulaTemplate.model.js";
import { subscriptionPackageModel } from "./modules/DB/models/subscriptionPackage.model.js";
import { userModel } from "./modules/DB/models/user.model.js";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ── Input JSON Types ──────────────────────────────────────────────────────────

interface RawAllowedCategory {
  categoryId: string;
  minItems?: number;
  maxItems?: number;
  minPercentage?: number;
  maxPercentage?: number;
  minPercentagePerItem?: number;
  maxPercentagePerItem?: number;
}

interface RawTemplateIngredient {
  ingredientId: string;
  minPercentage?: number;
  maxPercentage?: number;
  isRequired?: boolean;
  isQsBase?: boolean;
}

interface RawTemplatePhase {
  phaseId?: string;
  phaseName: string;
  minPercentage?: number;
  maxPercentage?: number;
  minItems?: number;
  maxItems?: number;
  allowedCategories?: RawAllowedCategory[];
  ingredients?: RawTemplateIngredient[];
}

interface RawCompatibilityRule {
  ruleType: RuleType;
  conditionCategory: string;
  requiredCategory?: string;
  restrictedCategory?: string;
  requiredPhaseName?: string;
  errorMessage: string;
  severity?: RuleSeverity;
}

interface RawTemplateV2 {
  templateName: string;
  category: string;
  packageName: string;
  formulaType: string;
  description?: string;
  activeStatus?: boolean;
  isFreeTrial?: boolean;
  packageId?: string;
  createdBy?: string;
  phases: RawTemplatePhase[];
  compatibilityRules?: RawCompatibilityRule[];
  methodSteps?: string[];
}

// ── Category Mapping (JSON descriptive names -> existing MongoDB category codes)

const CATEGORY_NAME_TO_CODE: Record<string, string> = {
  // Water & Hydrosols
  "Distilled Water": "CAT_WATER",
  "Water-Soluble Ingredients": "CAT_WATER",
  "Botanical Hydrosols": "CAT_WATER_ALTERNATIVES",

  // Humectants & Glycols
  Humectants: "CAT_HUMECTANT",
  "Barrier Humectants": "CAT_HUMECTANT",
  "Secondary Glycols": "CAT_HUMECTANT",
  Glycerin: "CAT_HUMECTANT",

  // Gums, Rheology Modifiers & Polymers
  "Natural Gums": "CAT_GUM_RHEOLOGY_MODIFIER",
  "Rheology Modifiers": "CAT_GUM_RHEOLOGY_MODIFIER",
  "Acid-Tolerant Gelling Agents": "CAT_GUM_RHEOLOGY_MODIFIER",
  "Acid-Tolerant Gums & Conditioning Polymers": "CAT_GUM_RHEOLOGY_MODIFIER",
  "Glycol-Compatible Gelling Agents": "CAT_GUM_RHEOLOGY_MODIFIER",
  "Acid & Electrolyte-Tolerant Suspending Polymers": "CAT_GUM_POLYMER",
  "Electrolyte-Tolerant Polymeric Thickeners": "CAT_GUM_POLYMER",
  "Yield-Value Suspending Polymers": "CAT_GUM_POLYMER",
  "Acrylic Polymer Thickeners": "CAT_GUM_POLYMER",
  "Electrolyte-Sensitive Carbomers": "CAT_GUM_POLYMER",
  "Standard Carbomer 940": "CAT_GUM_POLYMER",
  "Cationic Guar Polymers": "CAT_POLYQUATERNIUM_AGENT",

  // Chelating Agents
  "Chelating Agents": "CAT_CHELATING_AGENT",
  "Natural Chelating Agents": "CAT_CHELATING_AGENT",

  // Emulsifiers & Co-Emulsifiers
  "Natural Emulsifiers": "CAT_PRE_BLENDED_EMULSIFIER",
  "O/W Emulsifiers": "CAT_PRE_BLENDED_EMULSIFIER",
  "Cold-Process Co-Emulsifiers": "CAT_POLYMERIC_EMULSIFIER",
  "Natural Rinse-Off Emulsifiers": "CAT_NON_IONIC_EMULSIFIER_HIGH_HLB",
  "Rinse-Off Emulsifiers": "CAT_NON_IONIC_EMULSIFIER_HIGH_HLB",
  "Rinse-Off Oil Emulsifiers": "CAT_NON_IONIC_EMULSIFIER_HIGH_HLB",
  "Co-Emulsifiers & Thickeners": "CAT_NON_IONIC_EMULSIFIER_LOW_HLB",

  // Fatty Alcohols, Waxes & Structurants
  "Fatty Alcohols": "CAT_CONSISTENCY_FACTOR",
  "Fatty Alcohols & Waxes": "CAT_CONSISTENCY_FACTOR",
  "Fatty Acids & Alcohols (Hardeners)": "CAT_CONSISTENCY_FACTOR",
  "Structuring Waxes": "CAT_CONSISTENCY_FACTOR",
  "Natural Butters & Waxes": "CAT_CONSISTENCY_FACTOR",
  "Natural Butters & Structurants": "CAT_CONSISTENCY_FACTOR",
  "Oil Gelling & Suspending Agents": "CAT_STABILISING_AGENT_OIL_COMPATIBLE",

  // Oils, Butters & Esters
  "Organic Carrier Oils": "CAT_LIPIDS_OILS_BUTTERS",
  "Carrier Oils": "CAT_LIPIDS_OILS_BUTTERS",
  "Carrier Oils & Light Esters": "CAT_LIPIDS_OILS_BUTTERS",
  "Botanical & Carrier Oils": "CAT_LIPIDS_OILS_BUTTERS",
  "Additional Emollient Oils": "CAT_LIPIDS_OILS_BUTTERS",
  "Emollient Oils & Butters": "CAT_LIPIDS_OILS_BUTTERS",
  "Emollient Oils & Humectants": "CAT_LIPIDS_OILS_BUTTERS",
  "Light Emollient Esters": "CAT_LIPIDS_OILS_BUTTERS",
  "Light Emollient Oils": "CAT_LIPIDS_OILS_BUTTERS",
  "Light Scalp Oils & Emollients": "CAT_LIPIDS_OILS_BUTTERS",
  "Natural Butters": "CAT_LIPIDS_OILS_BUTTERS",
  "Natural Butters & Esters": "CAT_LIPIDS_OILS_BUTTERS",
  "Caprylic/Capric Triglyceride": "CAT_LIPIDS_OILS_BUTTERS",

  // Surfactants
  "Anhydrous Powder Surfactants": "CAT_ANIONIC_PRIMARY_SURFACTANT",
  "Secondary Powder Surfactants": "CAT_ANIONIC_PRIMARY_SURFACTANT",
  "Mild Anionic Surfactants": "CAT_ANIONIC_PRIMARY_SURFACTANT",
  "Primary Mild Anionic Surfactants": "CAT_ANIONIC_PRIMARY_SURFACTANT",
  "Amphoteric & Non-Ionic Co-Surfactants": "CAT_AMPHOTERIC_SECONDARY_SURFACTANT",
  "Amphoteric & Non-Ionic Liquid Surfactants": "CAT_AMPHOTERIC_SECONDARY_SURFACTANT",
  "Water-Based Liquid Surfactants": "CAT_AMPHOTERIC_SECONDARY_SURFACTANT",
  "Mild Co-Surfactants": "CAT_NON_IONIC_TERTIARY_SURFACTANT_MILDNE",
  "Mild Non-Ionic & Amphoteric Surfactants": "CAT_NON_IONIC_TERTIARY_SURFACTANT_MILDNE",
  "Non-Ionic & Amphoteric Co-Surfactants": "CAT_NON_IONIC_TERTIARY_SURFACTANT_MILDNE",
  "High-pH Glucoside Surfactants": "CAT_NON_IONIC_TERTIARY_SURFACTANT_MILDNE",

  // Refatting & Solubilizers
  "Refatting Emollients": "CAT_SUPERFATTING_AGENT",
  "Refatting & Solubilizing Emollients": "CAT_SUPERFATTING_AGENT",
  "Refatting Emollients & Solubilizers": "CAT_SUPERFATTING_AGENT",
  Solubilizers: "CAT_SOLUBILISER",
  "Rinse-Aid & Solubilizers": "CAT_SOLUBILISER",

  // Exfoliants, Beads, Clays & Powders
  "Botanical Exfoliant Powders": "CAT_ABRASIVE_AGENT",
  "Fine Facial Exfoliants": "CAT_ABRASIVE_AGENT",
  "Physical Abrasives": "CAT_ABRASIVE_AGENT",
  "Physical Exfoliant Powders": "CAT_ABRASIVE_AGENT",
  "Scalp Exfoliating Crystals": "CAT_ABRASIVE_AGENT",
  "Secondary Fine Exfoliants": "CAT_ABRASIVE_AGENT",
  "Soft Wax Exfoliating Beads": "CAT_ABRASIVE_AGENT",
  "Ultra-Fine Mineral Exfoliants": "CAT_ABRASIVE_AGENT",
  "Granulated Sugar (Sucrose)": "CAT_ABRASIVE_AGENT",
  "Fine Granulated Sugar (Sucrose)": "CAT_ABRASIVE_AGENT",
  "Sodium Chloride (Salt)": "CAT_ABRASIVE_AGENT",
  "Clays & Botanical Powders": "CAT_CLAY_OR_CHARCOAL",
  "Texturizers & Starches": "CAT_POWDER_TEXTURISERS",
  "Texturizing Powders": "CAT_POWDER_TEXTURISERS",

  // Actives & Extracts
  "Mild AHA & PHA Exfoliants": "CAT_ACTIVES",
  "PHA Exfoliating Acids": "CAT_ACTIVES",
  "Scalp Actives & AHA Extracts": "CAT_ACTIVES",
  "Soothing & Hydrating Actives": "CAT_ACTIVES",
  "Soothing Water-Soluble Actives": "CAT_ACTIVES",
  Urea: "CAT_ACTIVES",
  "Actives & Botanical Extracts": "CAT_ADDED_EXTRAS_EXTRACTS",
  "Botanical Barrier Extracts": "CAT_ADDED_EXTRAS_EXTRACTS",
  "Botanical Extracts": "CAT_ADDED_EXTRAS_EXTRACTS",
  "Enzymatic & Fruit Ferment Extracts": "CAT_ADDED_EXTRAS_EXTRACTS",
  "Glycerin-Based Botanical Extracts": "CAT_ADDED_EXTRAS_EXTRACTS",
  "Glycerin-Based Scalp Extracts": "CAT_ADDED_EXTRAS_EXTRACTS",
  "Soothing Botanical Extracts": "CAT_ADDED_EXTRAS_EXTRACTS",
  "Toning Botanical Extracts": "CAT_ADDED_EXTRAS_EXTRACTS",

  // Antioxidants & Preservatives
  Antioxidants: "CAT_ANTIOXIDANT",
  "Natural Antioxidants": "CAT_ANTIOXIDANT",
  "Oil-Soluble Antioxidants": "CAT_ANTIOXIDANT",
  Preservatives: "CAT_PRESERVATIVE",
  "Broad-Spectrum Preservatives": "CAT_PRESERVATIVE",
  "Natural Preservatives": "CAT_PRESERVATIVE",
  "Oil-Soluble Natural Preservatives": "CAT_PRESERVATIVE",
  "Oil-Soluble Preservatives": "CAT_PRESERVATIVE",
  "Wide-pH Preservatives": "CAT_PRESERVATIVE",

  // Essential Oils & Fragrance
  "Essential Oils": "CAT_ESSENTIAL_OIL_FRAGRANCE",
  "Fragrance & Essential Oils": "CAT_ESSENTIAL_OIL_FRAGRANCE",
  "Fragrance & Scalp Essential Oils": "CAT_ESSENTIAL_OIL_FRAGRANCE",
  "Cooling Essential Oils & Fragrance": "CAT_ESSENTIAL_OIL_FRAGRANCE",
  "Soap-Safe Fragrance & Essential Oils": "CAT_ESSENTIAL_OIL_FRAGRANCE",

  // Colorants & Pigments
  "Colorants & Pigments": "CAT_MICA_COLOURANTS",
  "Oil-Dispersible Pigments & Micas": "CAT_MICA_COLOURANTS",
  "Soap-Stable Micas & Pigments": "CAT_MICA_COLOURANTS",

  // pH Adjusters & Buffers
  "pH Adjusters": "PH",
  "pH Buffers": "CAT_BUFFER_SYSTEM",
  "Urea Stabilizing Buffers": "CAT_BUFFER_SYSTEM",

  // Soap Base (new category)
  "Butter Suspension Melt & Pour Soap Base": "CAT_SOAP_BASE",
};

// ── New Categories to Ensure Exist ────────────────────────────────────────────

interface SeedCategoryDef {
  code: string;
  name: string;
  description: string;
  iconEnum: CategoryIcon;
  displayOrder: number;
}

const ENSURE_CATEGORIES: SeedCategoryDef[] = [
  {
    code: "CAT_SOAP_BASE",
    name: "Melt & Pour Soap Base",
    description: "Pre-saponified melt & pour and butter suspension soap bases.",
    iconEnum: "Flask",
    displayOrder: 90,
  },
  {
    code: "CAT_BUFFER_SYSTEM",
    name: "Buffer system",
    description: "pH buffering and stabilizing systems for acids and urea.",
    iconEnum: "Shield",
    displayOrder: 91,
  },
  {
    code: "PH",
    name: "pH Adjusters",
    description: "Acids and bases used to adjust final cosmetic formulation pH.",
    iconEnum: "Flask",
    displayOrder: 92,
  },
];

// ── Missing Ingredients to Upsert ─────────────────────────────────────────────

interface SeedIngredientDef {
  internalCode: string;
  commercialName: string;
  inciName: string;
  categoryCode: string;
  primaryFunction: string;
  technicalDescription: string;
  minPercentage: number;
  maxPercentage: number;
  defaultPercentage: number;
  pHMin: number;
  pHMax: number;
  tempStabilityValue: number;
  solubility: Solubility;
  originSource: OriginSource;
  certifications: Certification[];
}

const MISSING_INGREDIENTS: SeedIngredientDef[] = [
  {
    internalCode: "V2-ING-001",
    commercialName: "Organic Sunflower Seed Oil",
    inciName: "Helianthus Annuus (Sunflower) Seed Oil",
    categoryCode: "CAT_LIPIDS_OILS_BUTTERS",
    primaryFunction: "Organic Carrier Oil / Emollient",
    technicalDescription:
      "Certified organic cold-pressed sunflower seed oil rich in linoleic acid and Vitamin E for lightweight skin conditioning.",
    minPercentage: 1,
    maxPercentage: 85,
    defaultPercentage: 10,
    pHMin: 0,
    pHMax: 14,
    tempStabilityValue: 80,
    solubility: "Oil Soluble",
    originSource: "Natural Origin",
    certifications: ["COSMOS Standard", "Ecocert"],
  },
  {
    internalCode: "V2-ING-002",
    commercialName: "Urea (Cosmetic Grade)",
    inciName: "Urea",
    categoryCode: "CAT_ACTIVES",
    primaryFunction: "Keratolytic & Deep Humectant Active",
    technicalDescription:
      "High-purity cosmetic grade urea for intense hydration and gentle keratolytic smoothing. Requires pH buffering (5.5-6.2) to prevent hydrolysis.",
    minPercentage: 2,
    maxPercentage: 20,
    defaultPercentage: 10,
    pHMin: 5.0,
    pHMax: 6.8,
    tempStabilityValue: 40,
    solubility: "Water Soluble",
    originSource: "Identical-Synthetic",
    certifications: ["Vegan Certified"],
  },
  {
    internalCode: "V2-ING-003",
    commercialName: "Butter Suspension Melt & Pour Soap Base",
    inciName:
      "Aqua, Glycerin, Sodium Stearate, Sorbitol, Sodium Laurate, Butyrospermum Parkii Butter, Mangifera Indica Seed Butter",
    categoryCode: "CAT_SOAP_BASE",
    primaryFunction: "Suspension Melt & Pour Soap Base",
    technicalDescription:
      "Triple-butter melt and pour soap base engineered with high yield value to suspend botanical exfoliants evenly without sinking.",
    minPercentage: 75,
    maxPercentage: 98,
    defaultPercentage: 90,
    pHMin: 8.5,
    pHMax: 10.5,
    tempStabilityValue: 75,
    solubility: "Water Soluble",
    originSource: "Natural Origin",
    certifications: ["Vegan Certified"],
  },
  {
    internalCode: "V2-ING-004",
    commercialName: "Fine Granulated Sugar (Sucrose)",
    inciName: "Sucrose",
    categoryCode: "CAT_ABRASIVE_AGENT",
    primaryFunction: "Gentle Crystal Exfoliant",
    technicalDescription:
      "Fine-grain cosmetic sucrose crystals providing gentle mechanical exfoliation and natural humectancy in anhydrous and polyol scrubs.",
    minPercentage: 10,
    maxPercentage: 65,
    defaultPercentage: 40,
    pHMin: 0,
    pHMax: 14,
    tempStabilityValue: 60,
    solubility: "Water Soluble",
    originSource: "Natural Origin",
    certifications: ["COSMOS Standard"],
  },
  {
    internalCode: "V2-ING-005",
    commercialName: "Granulated Sugar (Sucrose)",
    inciName: "Sucrose",
    categoryCode: "CAT_ABRASIVE_AGENT",
    primaryFunction: "Body Scrub Crystal Exfoliant",
    technicalDescription:
      "Medium-grain natural sucrose crystals for effective body polishing in anhydrous foaming and emulsifying sugar scrubs.",
    minPercentage: 15,
    maxPercentage: 65,
    defaultPercentage: 45,
    pHMin: 0,
    pHMax: 14,
    tempStabilityValue: 60,
    solubility: "Water Soluble",
    originSource: "Natural Origin",
    certifications: ["COSMOS Standard"],
  },
  {
    internalCode: "V2-ING-006",
    commercialName: "Fine Sea Salt (Sodium Chloride)",
    inciName: "Maris Sal (Sea Salt)",
    categoryCode: "CAT_ABRASIVE_AGENT",
    primaryFunction: "Mineral Crystal Exfoliant",
    technicalDescription:
      "Fine mineral-rich sea salt crystals ideal for dual-crystal body scrubs and detoxifying scalp polishes.",
    minPercentage: 5,
    maxPercentage: 45,
    defaultPercentage: 20,
    pHMin: 0,
    pHMax: 14,
    tempStabilityValue: 90,
    solubility: "Water Soluble",
    originSource: "Natural Origin",
    certifications: ["COSMOS Standard"],
  },
  {
    internalCode: "V2-ING-007",
    commercialName: "Gluconolactone (PHA)",
    inciName: "Gluconolactone",
    categoryCode: "CAT_ACTIVES",
    primaryFunction: "Polyhydroxy Acid (PHA) Exfoliant",
    technicalDescription:
      "Gentle next-generation PHA providing mild chemical exfoliation, humectant hydration, and antioxidant support for sensitive skin.",
    minPercentage: 2,
    maxPercentage: 10,
    defaultPercentage: 5,
    pHMin: 3.0,
    pHMax: 4.8,
    tempStabilityValue: 45,
    solubility: "Water Soluble",
    originSource: "Natural Origin",
    certifications: ["COSMOS Standard", "Ecocert"],
  },
  {
    internalCode: "V2-ING-008",
    commercialName: "Lactobionic Acid (PHA)",
    inciName: "Lactobionic Acid",
    categoryCode: "CAT_ACTIVES",
    primaryFunction: "Hydrating PHA Exfoliant",
    technicalDescription:
      "High-molecular-weight bionic acid offering ultra-gentle exfoliation, barrier strengthening, and water-binding humectancy.",
    minPercentage: 1,
    maxPercentage: 8,
    defaultPercentage: 3,
    pHMin: 3.0,
    pHMax: 4.8,
    tempStabilityValue: 45,
    solubility: "Water Soluble",
    originSource: "Bio-tech Synthetic",
    certifications: [],
  },
  {
    internalCode: "V2-ING-009",
    commercialName: "Sodium Citrate (pH & Urea Buffer)",
    inciName: "Sodium Citrate",
    categoryCode: "CAT_BUFFER_SYSTEM",
    primaryFunction: "pH Buffer & Urea Stabilizer",
    technicalDescription:
      "Buffering salt paired with citric acid or lactic acid to stabilize acidic gels and prevent pH drift in urea formulations.",
    minPercentage: 0.2,
    maxPercentage: 2.5,
    defaultPercentage: 0.8,
    pHMin: 3.0,
    pHMax: 8.0,
    tempStabilityValue: 80,
    solubility: "Water Soluble",
    originSource: "Identical-Synthetic",
    certifications: ["COSMOS Standard"],
  },
  {
    internalCode: "V2-ING-010",
    commercialName: "Sodium Lactate 60% Solution",
    inciName: "Sodium Lactate, Aqua",
    categoryCode: "CAT_BUFFER_SYSTEM",
    primaryFunction: "Humectant & Acid/Urea Buffer",
    technicalDescription:
      "Liquid sodium salt of lactic acid acting as both a powerful NMF humectant and stabilizing buffer for urea and PHA/AHA systems.",
    minPercentage: 0.5,
    maxPercentage: 5,
    defaultPercentage: 2,
    pHMin: 3.5,
    pHMax: 7.5,
    tempStabilityValue: 75,
    solubility: "Water Soluble",
    originSource: "Natural Origin",
    certifications: ["COSMOS Standard"],
  },
  {
    internalCode: "V2-ING-011",
    commercialName: "Lactic Acid 88% Solution",
    inciName: "Lactic Acid, Aqua",
    categoryCode: "PH",
    primaryFunction: "pH Adjuster & Mild AHA",
    technicalDescription:
      "Cosmetic-grade lactic acid solution used to lower and buffer formulation pH, especially in urea and gentle exfoliating systems.",
    minPercentage: 0.05,
    maxPercentage: 5,
    defaultPercentage: 0.3,
    pHMin: 2.5,
    pHMax: 6.5,
    tempStabilityValue: 70,
    solubility: "Water Soluble",
    originSource: "Natural Origin",
    certifications: ["COSMOS Standard"],
  },
  {
    internalCode: "V2-ING-012",
    commercialName: "Sodium Hydroxide 10% Solution",
    inciName: "Aqua, Sodium Hydroxide",
    categoryCode: "PH",
    primaryFunction: "Alkaline pH Adjuster",
    technicalDescription:
      "Pre-diluted 10% aqueous sodium hydroxide solution for precise upward pH adjustment in acidic PHA/AHA gels and cleansers.",
    minPercentage: 0.05,
    maxPercentage: 2,
    defaultPercentage: 0.2,
    pHMin: 3.0,
    pHMax: 12.0,
    tempStabilityValue: 80,
    solubility: "Water Soluble",
    originSource: "Identical-Synthetic",
    certifications: [],
  },
  {
    internalCode: "V2-ING-013",
    commercialName: "Green Coffee Bean Oil",
    inciName: "Coffea Arabica (Coffee) Seed Oil",
    categoryCode: "CAT_LIPIDS_OILS_BUTTERS",
    primaryFunction: "Revitalizing Botanical Oil",
    technicalDescription:
      "Cold-pressed unroasted coffee bean oil rich in phytosterols, caffeine, and essential fatty acids for revitalizing facial emulsions.",
    minPercentage: 0.5,
    maxPercentage: 6,
    defaultPercentage: 2,
    pHMin: 0,
    pHMax: 14,
    tempStabilityValue: 70,
    solubility: "Oil Soluble",
    originSource: "Natural Origin",
    certifications: ["COSMOS Standard"],
  },
  {
    internalCode: "V2-ING-014",
    commercialName: "Papain Enzyme (Papaya Ferment)",
    inciName: "Lactobacillus/Papaya Fruit Ferment Extract",
    categoryCode: "CAT_ADDED_EXTRAS_EXTRACTS",
    primaryFunction: "Enzymatic Exfoliant Extract",
    technicalDescription:
      "Proteolytic papaya fruit ferment providing gentle enzymatic resurfacing without irritation.",
    minPercentage: 0.5,
    maxPercentage: 5,
    defaultPercentage: 2,
    pHMin: 4.0,
    pHMax: 7.0,
    tempStabilityValue: 40,
    solubility: "Water Soluble",
    originSource: "Natural Origin",
    certifications: ["COSMOS Standard"],
  },
  {
    internalCode: "V2-ING-015",
    commercialName: "Bromelain Enzyme (Pineapple Ferment)",
    inciName: "Ananas Sativus (Pineapple) Fruit Extract",
    categoryCode: "CAT_ADDED_EXTRAS_EXTRACTS",
    primaryFunction: "Enzymatic Exfoliant Extract",
    technicalDescription:
      "Botanical pineapple enzyme extract supporting gentle keratolytic renewal in enzymatic polishes and masks.",
    minPercentage: 0.5,
    maxPercentage: 3,
    defaultPercentage: 1.5,
    pHMin: 4.0,
    pHMax: 7.0,
    tempStabilityValue: 40,
    solubility: "Water Soluble",
    originSource: "Natural Origin",
    certifications: ["COSMOS Standard"],
  },
  {
    internalCode: "V2-ING-016",
    commercialName: "Pomegranate Fruit Enzyme Ferment",
    inciName: "Lactobacillus/Punica Granatum Fruit Ferment Extract",
    categoryCode: "CAT_ADDED_EXTRAS_EXTRACTS",
    primaryFunction: "Fruit Ferment Exfoliant",
    technicalDescription:
      "Fermented pomegranate enzyme active that gently digests dull surface cells and brightens skin tone.",
    minPercentage: 1,
    maxPercentage: 5,
    defaultPercentage: 2,
    pHMin: 4.0,
    pHMax: 7.0,
    tempStabilityValue: 40,
    solubility: "Water Soluble",
    originSource: "Natural Origin",
    certifications: ["COSMOS Standard"],
  },
  {
    internalCode: "V2-ING-017",
    commercialName: "Jojoba Wax Exfoliating Beads",
    inciName: "Hydrogenated Jojoba Oil",
    categoryCode: "CAT_ABRASIVE_AGENT",
    primaryFunction: "Soft Spherical Exfoliating Beads",
    technicalDescription:
      "Biodegradable, smooth spherical jojoba wax beads that polish skin gently without micro-tears in suspending washes and facial gels.",
    minPercentage: 1,
    maxPercentage: 6,
    defaultPercentage: 2.5,
    pHMin: 3.0,
    pHMax: 10.0,
    tempStabilityValue: 45,
    solubility: "Dispersible",
    originSource: "Natural Origin",
    certifications: ["COSMOS Standard", "Ecocert"],
  },
  {
    internalCode: "V2-ING-018",
    commercialName: "Ultra-Fine Volcanic Pumice",
    inciName: "Pumice",
    categoryCode: "CAT_ABRASIVE_AGENT",
    primaryFunction: "Ultra-Fine Mineral Micro-Exfoliant",
    technicalDescription:
      "Micronized natural volcanic pumice powder (200-325 mesh) for smooth, effective facial micro-polishing in suspending foaming cleansers.",
    minPercentage: 1,
    maxPercentage: 8,
    defaultPercentage: 3,
    pHMin: 0,
    pHMax: 14,
    tempStabilityValue: 100,
    solubility: "Dispersible",
    originSource: "Natural Origin",
    certifications: ["COSMOS Standard"],
  },
  {
    internalCode: "V2-ING-019",
    commercialName: "Triacetin (Urea Stabilizer)",
    inciName: "Triacetin",
    categoryCode: "CAT_BUFFER_SYSTEM",
    primaryFunction: "Urea Hydrolysis Stabilizer",
    technicalDescription:
      "Secondary urea-stabilizing co-buffer that suppresses ammonia release and maintains pH stability over shelf life.",
    minPercentage: 0.5,
    maxPercentage: 2.5,
    defaultPercentage: 1,
    pHMin: 4.5,
    pHMax: 7.0,
    tempStabilityValue: 60,
    solubility: "Water Soluble",
    originSource: "Identical-Synthetic",
    certifications: [],
  },
  {
    internalCode: "V2-ING-020",
    commercialName: "Rose Otto Organic Hydrosol",
    inciName: "Rosa Damascena Flower Water",
    categoryCode: "CAT_WATER_ALTERNATIVES",
    primaryFunction: "Botanical Hydrosol",
    technicalDescription:
      "Steam-distilled organic Rosa Damascena floral water providing soothing, toning, and delicate natural aroma to organic emulsions.",
    minPercentage: 1,
    maxPercentage: 50,
    defaultPercentage: 10,
    pHMin: 4.0,
    pHMax: 6.5,
    tempStabilityValue: 75,
    solubility: "Water Soluble",
    originSource: "Natural Origin",
    certifications: ["COSMOS Standard", "Ecocert"],
  },
];

// ── Helpers ───────────────────────────────────────────────────────────────────

function extractPhaseLetter(phaseName: string, idx: number): string {
  const m = phaseName.match(/Phase\s+([A-F])\b/i);
  if (m && m[1]) return m[1].toUpperCase();
  return String.fromCharCode(65 + Math.min(idx, 5));
}

function clampPct(val: number): number {
  return Math.max(0, Math.min(100, val));
}

async function resolvePackage(
  packageName: string,
  allPackages: { _id: mongoose.Types.ObjectId; name: string }[]
): Promise<{ _id: mongoose.Types.ObjectId; name: string }> {
  const norm = packageName.trim().toLowerCase();

  // Exact match first
  const exact = allPackages.find((p) => p.name.trim().toLowerCase() === norm);
  if (exact) return exact;

  // Smart matching against existing production packages
  if (norm === "organic" || norm.includes("organic")) {
    const found = allPackages.find((p) => p.name.toLowerCase().includes("organic"));
    if (found) return found;
  }
  if (norm.includes("skin") && norm.includes("hair")) {
    const found = allPackages.find(
      (p) =>
        p.name.toLowerCase().includes("skin") &&
        p.name.toLowerCase().includes("hair")
    );
    if (found) return found;
  }
  if (norm.includes("makeup")) {
    const found = allPackages.find((p) => p.name.toLowerCase().includes("makeup"));
    if (found) return found;
  }

  throw new Error(
    `No existing SubscriptionPackage matched packageName "${packageName}". Available: ${allPackages
      .map((p) => p.name)
      .join(", ")}`
  );
}

// ── Main Seed Runner ──────────────────────────────────────────────────────────

async function run() {
  const uri = process.env.MONGO_URI || process.env.DB_URI;
  if (!uri) {
    throw new Error("Missing MONGO_URI (or DB_URI) in .env");
  }

  const dataPath = path.resolve(__dirname, "../data/formula-templates-import-v2.json");
  if (!fs.existsSync(dataPath)) {
    throw new Error(`Dataset JSON not found at ${dataPath}`);
  }

  const rawTemplates: RawTemplateV2[] = JSON.parse(fs.readFileSync(dataPath, "utf8"));
  console.log(`📦 Loaded ${rawTemplates.length} V2 templates from ${path.basename(dataPath)}`);

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 30000 });
  console.log("✅ Connected to MongoDB");

  const adminUser =
    (await userModel.findOne({ role: "admin" })) || (await userModel.findOne());
  const createdBy = adminUser ? adminUser._id : new mongoose.Types.ObjectId();

  // 1. Load existing Subscription Packages
  const allPackages = await subscriptionPackageModel
    .find({ activeStatus: true })
    .select("_id name")
    .lean();
  if (allPackages.length === 0) {
    throw new Error("No active SubscriptionPackages found in MongoDB.");
  }
  console.log(
    `📦 Found ${allPackages.length} active packages: ${allPackages
      .map((p) => `${p.name} (${p._id})`)
      .join(" | ")}`
  );

  // 2. Ensure required new categories exist (non-destructive $setOnInsert)
  for (const catDef of ENSURE_CATEGORIES) {
    await ingredientCategoryModel.findOneAndUpdate(
      { code: catDef.code },
      {
        $setOnInsert: {
          name: catDef.name,
          code: catDef.code,
          description: catDef.description,
          displayOrder: catDef.displayOrder,
          iconEnum: catDef.iconEnum,
          isMinAllowed: true,
          isMaxAllowed: true,
          isRequiredFormula: false,
          isAutoValidationEnabled: true,
          activeStatus: true,
          createdBy,
        },
      },
      { upsert: true, returnDocument: "after", runValidators: true, setDefaultsOnInsert: true }
    );
  }

  const allCategories = await ingredientCategoryModel
    .find({})
    .select("_id code name")
    .lean();
  const categoryIdByCode = new Map<string, mongoose.Types.ObjectId>();
  for (const c of allCategories) {
    categoryIdByCode.set(c.code.toUpperCase(), c._id as mongoose.Types.ObjectId);
  }
  console.log(`✅ Loaded ${categoryIdByCode.size} Ingredient Categories`);

  // 3. Ensure Phases A–D exist
  const phaseIdByLetter = new Map<string, mongoose.Types.ObjectId>();
  const phaseDescriptions: Record<string, string> = {
    A: "Primary base phase (Water / Lipid Base / Powder Base & initial dispersibles)",
    B: "Secondary formulation phase (Surfactants, Oil Phase, Pigments, or Humectants)",
    C: "Cool-down, preservation, actives, and finishing phase",
    D: "Exfoliating crystals or final finishing phase",
  };
  for (const letter of ["A", "B", "C", "D"]) {
    const phaseDoc = await phaseModel.findOneAndUpdate(
      { code: `PHASE_${letter}` },
      {
        $setOnInsert: {
          name: `Phase ${letter}`,
          code: `PHASE_${letter}`,
          description: phaseDescriptions[letter] || `Formulation Phase ${letter}`,
          createdBy,
        },
      },
      { upsert: true, returnDocument: "after", runValidators: true, setDefaultsOnInsert: true }
    );
    phaseIdByLetter.set(letter, phaseDoc._id as mongoose.Types.ObjectId);
  }
  console.log(`✅ Phases ready: ${[...phaseIdByLetter.keys()].join(", ")}`);

  // 4. Upsert Missing Ingredients (non-destructive $setOnInsert by internalCode)
  let upsertedIngs = 0;
  for (const ingDef of MISSING_INGREDIENTS) {
    const catId = categoryIdByCode.get(ingDef.categoryCode.toUpperCase());
    if (!catId) {
      throw new Error(`Category code ${ingDef.categoryCode} not found for ${ingDef.commercialName}`);
    }
    await ingredientModel.findOneAndUpdate(
      { internalCode: ingDef.internalCode },
      {
        $setOnInsert: {
          commercialName: ingDef.commercialName,
          inciName: ingDef.inciName,
          categoryId: catId,
          internalCode: ingDef.internalCode,
          primaryFunction: ingDef.primaryFunction,
          technicalDescription: ingDef.technicalDescription,
          keyBenefits: [],
          usageGuidelines: {
            minPercentage: ingDef.minPercentage,
            maxPercentage: ingDef.maxPercentage,
            defaultPercentage: ingDef.defaultPercentage,
            pHMin: ingDef.pHMin,
            pHMax: ingDef.pHMax,
            tempStabilityValue: ingDef.tempStabilityValue,
            solubility: ingDef.solubility,
          },
          originSource: ingDef.originSource,
          compatibilityScore: 100,
          certifications: ingDef.certifications,
          createdBy,
        },
      },
      { upsert: true, returnDocument: "after", runValidators: true, setDefaultsOnInsert: true }
    );
    upsertedIngs++;
  }
  console.log(`✅ Ensured ${upsertedIngs} V2 specialty/missing ingredients`);

  // 5. Load all ingredients from DB for matching & category-based phase population
  const allIngredients = await ingredientModel
    .find({})
    .select("_id commercialName inciName internalCode categoryId originSource certifications")
    .lean();

  const ingredientsByCatId = new Map<
    string,
    {
      _id: mongoose.Types.ObjectId;
      commercialName: string;
      internalCode: string;
      originSource?: string;
      certifications?: string[];
    }[]
  >();
  for (const ing of allIngredients) {
    const cid = String(ing.categoryId);
    if (!ingredientsByCatId.has(cid)) {
      ingredientsByCatId.set(cid, []);
    }
    ingredientsByCatId.get(cid)!.push(ing as any);
  }

  // Helper to resolve a direct ingredient name from the JSON to a real DB Ingredient doc
  const resolveDirectIngredient = (
    name: string
  ): { _id: mongoose.Types.ObjectId; categoryId: mongoose.Types.ObjectId; commercialName: string } => {
    const lower = name.trim().toLowerCase();

    // Explicit alias lookup for known direct ingredients in v2 JSON
    const aliasMatchers: Record<string, (i: any) => boolean> = {
      "distilled water": (i) =>
        String(i.categoryId) === String(categoryIdByCode.get("CAT_WATER")) &&
        i.commercialName.toLowerCase().includes("water"),
      "caprylic/capric triglyceride": (i) =>
        String(i.categoryId) === String(categoryIdByCode.get("CAT_LIPIDS_OILS_BUTTERS")) &&
        (i.commercialName.toLowerCase().includes("caprylic/capric") ||
          i.inciName.toLowerCase().includes("caprylic/capric")),
      glycerin: (i) =>
        String(i.categoryId) === String(categoryIdByCode.get("CAT_HUMECTANT")) &&
        i.commercialName.toLowerCase() === "glycerin",
      "sweet almond oil": (i) =>
        String(i.categoryId) === String(categoryIdByCode.get("CAT_LIPIDS_OILS_BUTTERS")) &&
        i.commercialName.toLowerCase() === "almond oil",
      "organic sunflower seed oil": (i) => i.internalCode === "V2-ING-001",
      "sodium cocoyl isethionate (sci)": (i) =>
        i.commercialName.toLowerCase().includes("sodium cocoyl isethionate"),
      urea: (i) => i.internalCode === "V2-ING-002",
      "butter suspension melt & pour soap base": (i) => i.internalCode === "V2-ING-003",
      "fine granulated sugar (sucrose)": (i) => i.internalCode === "V2-ING-004",
      "granulated sugar (sucrose)": (i) => i.internalCode === "V2-ING-005",
      "fine sea salt (sodium chloride)": (i) => i.internalCode === "V2-ING-006",
    };

    const aliasFn = aliasMatchers[lower];
    if (aliasFn) {
      const hit = allIngredients.find(aliasFn);
      if (hit) {
        return {
          _id: hit._id as mongoose.Types.ObjectId,
          categoryId: hit.categoryId as mongoose.Types.ObjectId,
          commercialName: hit.commercialName,
        };
      }
    }

    // Fallback: exact commercialName or inciName match
    const exact = allIngredients.find(
      (i) =>
        i.commercialName.trim().toLowerCase() === lower ||
        i.inciName.trim().toLowerCase() === lower
    );
    if (exact) {
      return {
        _id: exact._id as mongoose.Types.ObjectId,
        categoryId: exact.categoryId as mongoose.Types.ObjectId,
        commercialName: exact.commercialName,
      };
    }

    throw new Error(`Could not resolve direct ingredient "${name}" in MongoDB.`);
  };

  // Helper to resolve category name -> ObjectId (returns null for abstract rule labels)
  const resolveCategoryId = (catName?: string): mongoose.Types.ObjectId | null => {
    if (!catName) return null;
    const code = CATEGORY_NAME_TO_CODE[catName.trim()];
    if (code) {
      return categoryIdByCode.get(code.toUpperCase()) || null;
    }
    // Fallback: direct name match against DB categories
    const lower = catName.trim().toLowerCase();
    const direct = allCategories.find((c) => c.name.trim().toLowerCase() === lower);
    return direct ? (direct._id as mongoose.Types.ObjectId) : null;
  };

  // 6. Seed all 16 Formula Templates
  const MAX_INGREDIENTS_PER_CATEGORY = 35;
  const seededSummary: { name: string; pkg: string; phases: number; totalIngs: number; rules: number }[] = [];

  for (const tpl of rawTemplates) {
    const pkg = await resolvePackage(tpl.packageName, allPackages as any);
    const isOrganic =
      tpl.packageName.toLowerCase().includes("organic") ||
      tpl.category.toLowerCase() === "organic";

    const mappedPhases = tpl.phases.map((p, idx) => {
      const phaseLetter = extractPhaseLetter(p.phaseName, idx);
      const phaseObjId = phaseIdByLetter.get(phaseLetter);

      // Merge allowedCategories by resolved MongoDB categoryId so autoValidation never sees duplicate categoryIds
      const mergedAllowedMap = new Map<
        string,
        {
          categoryId: mongoose.Types.ObjectId;
          minItems: number;
          maxItems: number;
          minPercentage: number;
          maxPercentage: number;
          minPercentagePerItem: number;
          maxPercentagePerItem: number;
        }
      >();

      for (const rawAc of p.allowedCategories || []) {
        const catObjId = resolveCategoryId(rawAc.categoryId);
        if (!catObjId) {
          console.warn(
            `⚠️  Unmapped allowedCategory "${rawAc.categoryId}" in "${tpl.templateName}" / "${p.phaseName}"`
          );
          continue;
        }
        const key = catObjId.toString();
        const existing = mergedAllowedMap.get(key);
        const minItems = rawAc.minItems ?? 0;
        const maxItems = Math.max(rawAc.maxItems ?? 1, 1);
        const minPct = clampPct(rawAc.minPercentage ?? 0);
        const maxPct = clampPct(rawAc.maxPercentage ?? 100);
        const minPerItem = clampPct(rawAc.minPercentagePerItem ?? 0);
        const maxPerItem = clampPct(rawAc.maxPercentagePerItem ?? maxPct);

        if (!existing) {
          mergedAllowedMap.set(key, {
            categoryId: catObjId,
            minItems,
            maxItems,
            minPercentage: minPct,
            maxPercentage: maxPct,
            minPercentagePerItem: minPerItem,
            maxPercentagePerItem: maxPerItem,
          });
        } else {
          existing.minItems += minItems;
          existing.maxItems += maxItems;
          existing.minPercentage = clampPct(existing.minPercentage + minPct);
          existing.maxPercentage = clampPct(existing.maxPercentage + maxPct);
          existing.minPercentagePerItem = Math.min(existing.minPercentagePerItem, minPerItem);
          existing.maxPercentagePerItem = Math.max(existing.maxPercentagePerItem, maxPerItem);
        }
      }

      // Build phase.ingredients[]: direct/base ingredients first, then category ingredients
      const seenIngIds = new Set<string>();
      const mappedIngredients: {
        ingredientId: mongoose.Types.ObjectId;
        minPercentage: number;
        maxPercentage: number;
        isRequired: boolean;
        isQsBase: boolean;
      }[] = [];

      // 6a. Direct/base ingredients from JSON
      for (const rawIng of p.ingredients || []) {
        const resolved = resolveDirectIngredient(rawIng.ingredientId);
        const idStr = resolved._id.toString();
        if (!seenIngIds.has(idStr)) {
          seenIngIds.add(idStr);
          const minPct = clampPct(rawIng.minPercentage ?? 0);
          const maxPct = Math.max(minPct, clampPct(rawIng.maxPercentage ?? 100));
          mappedIngredients.push({
            ingredientId: resolved._id,
            minPercentage: minPct,
            maxPercentage: maxPct,
            isRequired: Boolean(rawIng.isRequired),
            isQsBase: Boolean(rawIng.isQsBase),
          });
        }

        // Ensure the direct ingredient's categoryId is also present in allowedCategories
        // so autoValidation.service.ts never rejects it as an "Unauthorized Category"
        const directCatKey = resolved.categoryId.toString();
        if (!mergedAllowedMap.has(directCatKey)) {
          const minPct = clampPct(rawIng.minPercentage ?? 0);
          const maxPct = Math.max(minPct, clampPct(rawIng.maxPercentage ?? 100));
          mergedAllowedMap.set(directCatKey, {
            categoryId: resolved.categoryId,
            minItems: rawIng.isRequired ? 1 : 0,
            maxItems: 2,
            minPercentage: rawIng.isRequired ? minPct : 0,
            maxPercentage: maxPct,
            minPercentagePerItem: minPct,
            maxPercentagePerItem: maxPct,
          });
        }
      }

      // 6b. Populate selectable ingredients from each allowedCategory so the Formula Builder UI works
      for (const ac of mergedAllowedMap.values()) {
        const catIngs = ingredientsByCatId.get(ac.categoryId.toString()) || [];
        // Prioritize V2 specialty ingredients, then organic/natural when organic template
        const sortedCatIngs = [...catIngs].sort((a, b) => {
          const aV2 = a.internalCode.startsWith("V2-") ? 0 : 1;
          const bV2 = b.internalCode.startsWith("V2-") ? 0 : 1;
          if (aV2 !== bV2) return aV2 - bV2;
          if (isOrganic) {
            const aOrg =
              a.originSource === "Natural Origin" ||
              (a.certifications || []).includes("COSMOS Standard")
                ? 0
                : 1;
            const bOrg =
              b.originSource === "Natural Origin" ||
              (b.certifications || []).includes("COSMOS Standard")
                ? 0
                : 1;
            if (aOrg !== bOrg) return aOrg - bOrg;
          }
          return a.commercialName.localeCompare(b.commercialName);
        });

        let addedForCat = 0;
        for (const ing of sortedCatIngs) {
          if (addedForCat >= MAX_INGREDIENTS_PER_CATEGORY) break;
          const idStr = ing._id.toString();
          if (seenIngIds.has(idStr)) continue;
          seenIngIds.add(idStr);
          addedForCat++;

          mappedIngredients.push({
            ingredientId: ing._id,
            minPercentage: ac.minPercentagePerItem,
            maxPercentage: Math.max(ac.minPercentagePerItem, ac.maxPercentagePerItem),
            isRequired: false,
            isQsBase: false,
          });
        }
      }

      const maxItems = Math.max(p.maxItems ?? 1, 1);
      const minItems = Math.min(p.minItems ?? 0, maxItems);

      return {
        phaseId: phaseObjId,
        phaseName: p.phaseName.trim(),
        minPercentage: clampPct(p.minPercentage ?? 0),
        maxPercentage: clampPct(p.maxPercentage ?? 100),
        minItems,
        maxItems,
        allowedCategories: [...mergedAllowedMap.values()],
        ingredients: mappedIngredients,
      };
    });

    // 6c. Map compatibilityRules to real MongoDB category ObjectIds
    const mappedRules: {
      ruleType: RuleType;
      conditionCategory: mongoose.Types.ObjectId;
      requiredCategory?: mongoose.Types.ObjectId;
      restrictedCategory?: mongoose.Types.ObjectId;
      requiredPhaseName?: string;
      errorMessage: string;
      severity: RuleSeverity;
    }[] = [];

    for (const r of tpl.compatibilityRules || []) {
      const condId = resolveCategoryId(r.conditionCategory);
      if (!condId) continue;

      if (r.ruleType === "REQUIRE_CATEGORY") {
        const reqId = resolveCategoryId(r.requiredCategory);
        if (!reqId || reqId.equals(condId)) continue;
        mappedRules.push({
          ruleType: r.ruleType,
          conditionCategory: condId,
          requiredCategory: reqId,
          errorMessage: r.errorMessage,
          severity: r.severity || "error",
        });
      } else if (r.ruleType === "RESTRICT_COMBINATION") {
        const restId = resolveCategoryId(r.restrictedCategory);
        // Skip abstract non-categories or self-conflicts (same DB categoryId)
        if (!restId || restId.equals(condId)) continue;
        mappedRules.push({
          ruleType: r.ruleType,
          conditionCategory: condId,
          restrictedCategory: restId,
          errorMessage: r.errorMessage,
          severity: r.severity || "error",
        });
      } else if (r.ruleType === "REQUIRE_PHASE" && r.requiredPhaseName) {
        mappedRules.push({
          ruleType: r.ruleType,
          conditionCategory: condId,
          requiredPhaseName: r.requiredPhaseName.trim(),
          errorMessage: r.errorMessage,
          severity: r.severity || "error",
        });
      }
    }

    // 6d. Upsert the FormulaTemplate (idempotent by templateName + packageId)
    await formulaTemplateModel.findOneAndUpdate(
      { templateName: tpl.templateName.trim(), packageId: pkg._id },
      {
        $set: {
          templateName: tpl.templateName.trim(),
          category: tpl.category.trim(),
          formulaType: tpl.formulaType.trim(),
          packageId: pkg._id,
          description: (tpl.description || "").trim(),
          phases: mappedPhases,
          compatibilityRules: mappedRules,
          methodSteps: (tpl.methodSteps || []).map((s) => s.trim()).filter(Boolean),
          activeStatus: tpl.activeStatus ?? true,
          createdBy,
        },
        $setOnInsert: {
          isFreeTrial: tpl.isFreeTrial ?? false,
        },
      },
      { upsert: true, returnDocument: "after", runValidators: true, setDefaultsOnInsert: true }
    );

    const totalIngs = mappedPhases.reduce((acc, ph) => acc + ph.ingredients.length, 0);
    seededSummary.push({
      name: tpl.templateName,
      pkg: pkg.name,
      phases: mappedPhases.length,
      totalIngs,
      rules: mappedRules.length,
    });
  }

  console.log("\n✅ Seeded 16 V2 Formula Templates:");
  for (const item of seededSummary) {
    console.log(
      `   • ${item.name} -> [${item.pkg}] | phases: ${item.phases} | ingredients: ${item.totalIngs} | rules: ${item.rules}`
    );
  }

  console.log("\n🎉 V2 templates seed completed successfully!");
  await mongoose.disconnect();
  process.exit(0);
}

run().catch((err) => {
  console.error("❌ V2 templates seed failed:", err);
  process.exit(1);
});
