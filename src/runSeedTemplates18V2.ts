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

// ── Types ────────────────────────────────────────────────────────────────────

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

interface RawTemplate18 {
  templateName: string;
  category: string;
  packageName?: string;
  formulaType: string;
  description?: string;
  activeStatus?: boolean;
  isFreeTrial?: boolean;
  phases: RawTemplatePhase[];
  compatibilityRules?: RawCompatibilityRule[];
  methodSteps?: string[];
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function normalizeKey(str?: string): string {
  return String(str || "")
    .toLowerCase()
    .replace(/solubiliser/g, "solubilizer")
    .replace(/stabilising/g, "stabilizing")
    .replace(/glycerine/g, "glycerin")
    .replace(/sulphate/g, "sulfate")
    .replace(/colour/g, "color")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function clampPct(val: number | undefined, fallback = 0): number {
  const n = Number(val);
  if (Number.isNaN(n)) return fallback;
  return Math.max(0, Math.min(100, Number(n.toFixed(4))));
}

function extractPhaseLetter(phaseName: string, idx: number): string {
  const match = String(phaseName || "").match(/phase\s*([a-z])/i);
  if (match?.[1]) return match[1].toUpperCase();
  return String.fromCharCode(65 + Math.min(idx, 25));
}

function buildDescriptivePhaseName(p: RawTemplatePhase, letter: string): string {
  const raw = String(p.phaseName || `Phase ${letter}`).trim();
  // Keep as-is if it already has a descriptive suffix
  if (/[—–-]/.test(raw) && raw.length > 10) return raw;

  const labels: string[] = [];
  const pushUnique = (label: string) => {
    const clean = label.trim();
    if (!clean) return;
    if (!labels.some((x) => x.toLowerCase() === clean.toLowerCase())) {
      labels.push(clean);
    }
  };

  for (const ing of p.ingredients || []) {
    pushUnique(ing.ingredientId);
  }

  for (const ac of p.allowedCategories || []) {
    const norm = normalizeKey(ac.categoryId);
    if (norm === "water alternatives" && labels.some((l) => l.toLowerCase() === "water")) {
      continue;
    }
    if (norm === "chelating agent" && labels.length >= 2) {
      continue;
    }
    pushUnique(ac.categoryId);
  }

  if (labels.length === 0) return raw;
  const shown = labels.slice(0, 3);
  const title =
    shown.length === 1
      ? shown[0]
      : `${shown.slice(0, -1).join(", ")} & ${shown[shown.length - 1]}`;
  return `Phase ${letter} — ${title}`;
}

// ── Category Mapping (exact JSON names -> existing DB category codes) ────────

const CATEGORY_NAME_TO_CODE: Record<string, string> = {
  "water alternatives": "CAT_WATER_ALTERNATIVES",
  "chelating agent": "CAT_CHELATING_AGENT",
  "actives": "CAT_ACTIVES",
  "added extras extracts": "CAT_ADDED_EXTRAS_EXTRACTS",
  "humectant": "CAT_HUMECTANT",
  "gum polymer": "CAT_GUM_POLYMER",
  "solubilizer": "CAT_SOLUBILISER",
  "essential oil fragrance": "CAT_ESSENTIAL_OIL_FRAGRANCE",
  "antioxidant": "CAT_ANTIOXIDANT",
  "preservative": "CAT_PRESERVATIVE",
  "anionic emulsifier": "CAT_ANIONIC_EMULSIFIER",
  "non ionic emulsifier high hlb": "CAT_NON_IONIC_EMULSIFIER_HIGH_HLB",
  "non ionic emulsifier low hlb": "CAT_NON_IONIC_EMULSIFIER_LOW_HLB",
  "consistency factor": "CAT_CONSISTENCY_FACTOR",
  "lipids oils and butters": "CAT_LIPIDS_OILS_BUTTERS",
  "anionic primary surfactant": "CAT_ANIONIC_PRIMARY_SURFACTANT",
  "amphoteric secondary surfactant": "CAT_AMPHOTERIC_SECONDARY_SURFACTANT",
  "non ionic tertiary surfactant mildness additive": "CAT_NON_IONIC_TERTIARY_SURFACTANT_MILDNE",
  "clay or charcoal": "CAT_CLAY_OR_CHARCOAL",
  "shimmery mica": "CAT_SHIMMERY_MICA",
  "abrasive agent": "CAT_ABRASIVE_AGENT",
  "stabilizing agent oil compatible": "CAT_STABILISING_AGENT_OIL_COMPATIBLE",
  "superfatting agent": "CAT_SUPERFATTING_AGENT",
  "polymeric emulsifier": "CAT_POLYMERIC_EMULSIFIER",
  "polyquaternium agent": "CAT_POLYQUATERNIUM_AGENT",
};

const CATEGORY_FALLBACK_CODES: Record<string, string[]> = {
  "gum polymer": ["CAT_GUM_POLYMER", "CAT_GUM_RHEOLOGY_MODIFIER"],
  "shimmery mica": ["CAT_SHIMMERY_MICA", "CAT_MICA_COLOURANTS"],
  "anionic emulsifier": ["CAT_ANIONIC_EMULSIFIER", "CAT_PRE_BLENDED_EMULSIFIER"],
};

// ── Direct / Base Ingredient Aliases & Creation Fallbacks (zero duplicates) ──

interface BaseIngredientFallback {
  aliases: string[];
  internalCode: string;
  commercialName: string;
  inciName: string;
  categoryHint: string;
  fallbackCategoryCode: string;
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

const BASE_INGREDIENT_DEFS: Record<string, BaseIngredientFallback> = {
  "water": {
    aliases: ["water", "aqua", "purified water", "distilled water", "deionized water", "aqua water"],
    internalCode: "T18-ING-WATER",
    commercialName: "Water",
    inciName: "Aqua",
    categoryHint: "Water alternatives",
    fallbackCategoryCode: "CAT_WATER",
    primaryFunction: "Primary Solvent / Q.S. Base",
    technicalDescription: "Deionized / purified cosmetic-grade water.",
    minPercentage: 0,
    maxPercentage: 100,
    defaultPercentage: 70,
    pHMin: 0,
    pHMax: 14,
    tempStabilityValue: 100,
    solubility: "Water Soluble",
    originSource: "Natural Origin",
    certifications: ["COSMOS Standard"],
  },
  "sodium cocoyl isethionate sci": {
    aliases: ["sodium cocoyl isethionate sci", "sodium cocoyl isethionate", "sci", "sci powder"],
    internalCode: "T18-ING-SCI",
    commercialName: "Sodium Cocoyl Isethionate (SCI)",
    inciName: "Sodium Cocoyl Isethionate",
    categoryHint: "Anionic (primary) surfactant",
    fallbackCategoryCode: "CAT_ANIONIC_PRIMARY_SURFACTANT",
    primaryFunction: "Mild Primary Anionic Surfactant",
    technicalDescription: "Ultra-mild coconut-derived powdered anionic surfactant for syndet bars and foaming scrubs.",
    minPercentage: 5,
    maxPercentage: 70,
    defaultPercentage: 50,
    pHMin: 4.5,
    pHMax: 7.5,
    tempStabilityValue: 80,
    solubility: "Dispersible",
    originSource: "Natural Origin",
    certifications: ["Vegan Certified"],
  },
  "jojoba oil": {
    aliases: ["jojoba oil", "golden jojoba oil", "simmondsia chinensis seed oil", "simmondsia chinensis jojoba seed oil"],
    internalCode: "T18-ING-JOJOBA",
    commercialName: "Jojoba oil",
    inciName: "Simmondsia Chinensis (Jojoba) Seed Oil",
    categoryHint: "Lipids (oils & butters)",
    fallbackCategoryCode: "CAT_LIPIDS_OILS_BUTTERS",
    primaryFunction: "Emollient / Liquid Wax Ester",
    technicalDescription: "Sebum-mimicking botanical liquid wax ester with high oxidative stability.",
    minPercentage: 1,
    maxPercentage: 100,
    defaultPercentage: 10,
    pHMin: 0,
    pHMax: 14,
    tempStabilityValue: 85,
    solubility: "Oil Soluble",
    originSource: "Natural Origin",
    certifications: ["COSMOS Standard"],
  },
  "sugar sucrose": {
    aliases: ["sugar sucrose", "sucrose", "sugar", "cane sugar", "granulated sugar", "white sugar"],
    internalCode: "T18-ING-SUGAR",
    commercialName: "Sugar (Sucrose)",
    inciName: "Sucrose",
    categoryHint: "Abrasive agent",
    fallbackCategoryCode: "CAT_ABRASIVE_AGENT",
    primaryFunction: "Natural Humectant Exfoliant",
    technicalDescription: "Fine granulated sucrose crystals providing gentle water-soluble physical exfoliation.",
    minPercentage: 15,
    maxPercentage: 65,
    defaultPercentage: 50,
    pHMin: 4,
    pHMax: 8,
    tempStabilityValue: 50,
    solubility: "Water Soluble",
    originSource: "Natural Origin",
    certifications: ["COSMOS Standard", "Vegan Certified"],
  },
  "caprylic capric triglycerides": {
    aliases: ["caprylic capric triglycerides", "caprylic capric triglyceride", "fractionated coconut oil", "mct oil"],
    internalCode: "T18-ING-CCT",
    commercialName: "Caprylic/Capric Triglycerides",
    inciName: "Caprylic/Capric Triglyceride",
    categoryHint: "Lipids (oils & butters)",
    fallbackCategoryCode: "CAT_LIPIDS_OILS_BUTTERS",
    primaryFunction: "Light Emollient / Solvent",
    technicalDescription: "Fast-absorbing, ultra-stable medium-chain triglyceride emollient.",
    minPercentage: 1,
    maxPercentage: 90,
    defaultPercentage: 20,
    pHMin: 0,
    pHMax: 14,
    tempStabilityValue: 95,
    solubility: "Oil Soluble",
    originSource: "Natural Origin",
    certifications: ["COSMOS Standard"],
  },
  "almond oil": {
    aliases: ["almond oil", "sweet almond oil", "prunus amygdalus dulcis oil", "prunus amygdalus dulcis sweet almond oil"],
    internalCode: "T18-ING-ALMOND",
    commercialName: "Almond oil",
    inciName: "Prunus Amygdalus Dulcis (Sweet Almond) Oil",
    categoryHint: "Lipids (oils & butters)",
    fallbackCategoryCode: "CAT_LIPIDS_OILS_BUTTERS",
    primaryFunction: "Nourishing Emollient Oil",
    technicalDescription: "Rich oleic-acid botanical carrier oil ideal for dry skin and body polishes.",
    minPercentage: 1,
    maxPercentage: 100,
    defaultPercentage: 20,
    pHMin: 0,
    pHMax: 14,
    tempStabilityValue: 75,
    solubility: "Oil Soluble",
    originSource: "Natural Origin",
    certifications: ["COSMOS Standard"],
  },
  "urea": {
    aliases: ["urea", "urea cosmetic grade", "carbamide", "cosmetic urea"],
    internalCode: "V2-ING-002",
    commercialName: "Urea",
    inciName: "Urea",
    categoryHint: "Actives",
    fallbackCategoryCode: "CAT_ACTIVES",
    primaryFunction: "Keratolytic & Deep Humectant Active",
    technicalDescription: "High-purity cosmetic grade urea for intense hydration and gentle keratolytic smoothing.",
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
  "sunflower oil": {
    aliases: ["sunflower oil", "sunflower seed oil", "organic sunflower seed oil", "helianthus annuus seed oil", "helianthus annuus sunflower seed oil"],
    internalCode: "V2-ING-001",
    commercialName: "Sunflower oil",
    inciName: "Helianthus Annuus (Sunflower) Seed Oil",
    categoryHint: "Lipids (oils & butters)",
    fallbackCategoryCode: "CAT_LIPIDS_OILS_BUTTERS",
    primaryFunction: "Organic Carrier Oil / Emollient",
    technicalDescription: "Cold-pressed botanical sunflower seed oil rich in linoleic acid and Vitamin E.",
    minPercentage: 1,
    maxPercentage: 100,
    defaultPercentage: 20,
    pHMin: 0,
    pHMax: 14,
    tempStabilityValue: 80,
    solubility: "Oil Soluble",
    originSource: "Natural Origin",
    certifications: ["COSMOS Standard", "Ecocert"],
  },
  "sea salt sodium chloride": {
    aliases: ["sea salt sodium chloride", "sea salt", "sodium chloride", "maris sal", "fine sea salt"],
    internalCode: "T18-ING-SEASALT",
    commercialName: "Sea Salt (Sodium Chloride)",
    inciName: "Maris Sal (Sodium Chloride)",
    categoryHint: "Abrasive agent",
    fallbackCategoryCode: "CAT_ABRASIVE_AGENT",
    primaryFunction: "Mineral Exfoliant",
    technicalDescription: "Fine mineral sea salt crystals for invigorating body exfoliation.",
    minPercentage: 5,
    maxPercentage: 60,
    defaultPercentage: 25,
    pHMin: 4,
    pHMax: 9,
    tempStabilityValue: 80,
    solubility: "Water Soluble",
    originSource: "Natural Origin",
    certifications: ["COSMOS Standard"],
  },
  "glycerin": {
    aliases: ["glycerin", "glycerine", "vegetable glycerin", "glycerol"],
    internalCode: "T18-ING-GLYCERIN",
    commercialName: "Glycerin",
    inciName: "Glycerin",
    categoryHint: "Humectant",
    fallbackCategoryCode: "CAT_HUMECTANT",
    primaryFunction: "Humectant / Glycol Base",
    technicalDescription: "Plant-derived humectant and gum dispersant.",
    minPercentage: 1,
    maxPercentage: 70,
    defaultPercentage: 5,
    pHMin: 2,
    pHMax: 12,
    tempStabilityValue: 90,
    solubility: "Water Soluble",
    originSource: "Natural Origin",
    certifications: ["COSMOS Standard", "Vegan Certified"],
  },
  "butter suspension melt and pour soap base": {
    aliases: [
      "butter suspension melt and pour soap base",
      "melt and pour soap base",
      "suspension melt and pour soap base",
      "triple butter soap base",
    ],
    internalCode: "V2-ING-003",
    commercialName: "Butter Suspension Melt & Pour Soap Base",
    inciName: "Aqua, Glycerin, Sodium Stearate, Sorbitol, Sodium Laurate, Butyrospermum Parkii Butter, Mangifera Indica Seed Butter",
    categoryHint: "Melt & Pour Soap Base",
    fallbackCategoryCode: "CAT_SOAP_BASE",
    primaryFunction: "Melt & Pour Soap Base",
    technicalDescription: "Triple-butter suspending melt-and-pour soap base engineered to keep exfoliants evenly suspended.",
    minPercentage: 80,
    maxPercentage: 99,
    defaultPercentage: 90,
    pHMin: 8.5,
    pHMax: 10.5,
    tempStabilityValue: 70,
    solubility: "Water Soluble",
    originSource: "Natural Origin",
    certifications: ["Vegan Certified"],
  },
};

// ── CLI Args ─────────────────────────────────────────────────────────────────

function parseArgs(argv: string[]) {
  let filePath: string | null = null;
  let dryRun = false;
  for (let i = 0; i < argv.length; i++) {
    if ((argv[i] === "--file" || argv[i] === "-f") && argv[i + 1]) {
      filePath = argv[++i]!;
    } else if (argv[i] === "--dry-run") {
      dryRun = true;
    }
  }
  return { filePath, dryRun };
}

function resolvePackage(
  category: string,
  allPackages: { _id: mongoose.Types.ObjectId; name: string; description?: string }[]
) {
  const norm = normalizeKey(category);
  const scored = allPackages.map((pkg) => {
    const name = normalizeKey(pkg.name);
    const desc = normalizeKey(pkg.description);
    let score = 0;
    if (norm.includes("organic")) {
      if (name === "organic") score += 100;
      else if (name.includes("organic")) score += 80;
      else if (desc.includes("organic")) score += 30;
    } else if (norm.includes("hair")) {
      if (name === "haircare" || name === "hair care") score += 100;
      else if (name.includes("hair") && !name.includes("organic")) score += 85;
      else if (name.includes("skin") && name.includes("hair")) score += 80;
    } else if (norm.includes("skin")) {
      if (name === "skincare" || name === "skin care") score += 100;
      else if (name.includes("skin") && !name.includes("organic")) score += 85;
      else if (name.includes("skin") && name.includes("hair")) score += 80;
    }
    return { pkg, score };
  });

  scored.sort((a, b) => b.score - a.score);
  if (scored[0] && scored[0].score > 0) return scored[0].pkg;
  throw new Error(`No matching SubscriptionPackage found for template category "${category}".`);
}

// ── Main Seed Runner ─────────────────────────────────────────────────────────

async function run() {
  const { filePath: cliFilePath, dryRun } = parseArgs(process.argv.slice(2));
  const uri = process.env.MONGO_URI || process.env.DB_URI || process.env.MONGODB_URI;
  if (!uri) {
    console.error("❌ MONGO_URI (or DB_URI) is not defined in environment");
    process.exit(1);
  }

  const candidatePaths = [
    cliFilePath,
    path.resolve(__dirname, "../data/cosmetic_formulation_templates_18-v2.json"),
    "c:\\Users\\amrmo\\Downloads\\Mobile Devices\\cosmetic_formulation_templates_18-v2.json",
  ].filter(Boolean) as string[];

  const jsonPath = candidatePaths.find((p) => fs.existsSync(p));
  if (!jsonPath) {
    console.error("❌ Could not find cosmetic_formulation_templates_18-v2.json. Pass --file <path>.");
    process.exit(1);
  }

  console.log(`\n🚀 Seeding 18 Cosmetic Formulation Templates (V2)`);
  console.log(`   File : ${jsonPath}`);
  console.log(`   Mode : ${dryRun ? "DRY RUN (no DB writes)" : "LIVE UPSERT"}\n`);

  const rawJson = JSON.parse(fs.readFileSync(jsonPath, "utf-8"));
  const rawTemplates: RawTemplate18[] = Array.isArray(rawJson.templates)
    ? rawJson.templates
    : Array.isArray(rawJson)
    ? rawJson
    : [];

  if (rawTemplates.length === 0) {
    throw new Error("No templates found in JSON file.");
  }

  await mongoose.connect(uri);
  console.log("✅ Connected to MongoDB");

  // 1. Admin user & Packages
  const adminUser =
    (await userModel.findOne({ role: "admin" }).select("_id email").lean()) ||
    (await userModel.findOne().select("_id email").lean());
  if (!adminUser) throw new Error("No user found in MongoDB for createdBy.");
  const createdBy = adminUser._id as mongoose.Types.ObjectId;

  const allPackages = await subscriptionPackageModel
    .find({})
    .select("_id name description")
    .lean();
  console.log(`✅ Packages (${allPackages.length}): ${allPackages.map((p) => p.name).join(" | ")}`);

  // 2. Ensure Soap Base category exists if needed & load all categories
  if (!dryRun) {
    await ingredientCategoryModel.findOneAndUpdate(
      { code: "CAT_SOAP_BASE" },
      {
        $setOnInsert: {
          code: "CAT_SOAP_BASE",
          name: "Melt & Pour Soap Base",
          description: "Pre-saponified melt & pour and butter suspension soap bases.",
          iconEnum: "Flask" as CategoryIcon,
          displayOrder: 90,
          activeStatus: true,
        },
      },
      { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
    );
  }

  const allCategories = await ingredientCategoryModel
    .find({})
    .select("_id code name")
    .lean();

  const categoryIdByCode = new Map<string, mongoose.Types.ObjectId>();
  const categoryIdByNormName = new Map<string, mongoose.Types.ObjectId>();
  for (const c of allCategories) {
    const id = c._id as mongoose.Types.ObjectId;
    if (c.code) categoryIdByCode.set(c.code.toUpperCase(), id);
    if (c.name) categoryIdByNormName.set(normalizeKey(c.name), id);
  }
  console.log(`✅ Loaded ${allCategories.length} Ingredient Categories`);

  const resolveCategoryId = (rawName?: string): mongoose.Types.ObjectId | null => {
    if (!rawName) return null;
    const norm = normalizeKey(rawName);
    if (categoryIdByNormName.has(norm)) return categoryIdByNormName.get(norm)!;

    const mappedCode = CATEGORY_NAME_TO_CODE[norm];
    if (mappedCode && categoryIdByCode.has(mappedCode.toUpperCase())) {
      return categoryIdByCode.get(mappedCode.toUpperCase())!;
    }
    const fallbacks = CATEGORY_FALLBACK_CODES[norm] || [];
    for (const fc of fallbacks) {
      if (categoryIdByCode.has(fc.toUpperCase())) {
        return categoryIdByCode.get(fc.toUpperCase())!;
      }
    }
    return null;
  };

  // 3. Ensure Phases A–F exist
  const phaseIdByLetter = new Map<string, mongoose.Types.ObjectId>();
  const phaseDescriptions: Record<string, string> = {
    A: "Primary base phase (Water / Lipid Base / Powder Base & initial dispersibles)",
    B: "Secondary formulation phase (Humectants, Gums, Surfactants, or Oil Phase)",
    C: "Emulsification, Oil Phase, or Solubilised Fragrance Phase",
    D: "Cool-down actives, extracts, exfoliants, or preservation phase",
    E: "Exfoliating crystals, beads, or preservation phase",
    F: "Final preservation and finishing phase",
  };

  for (const letter of ["A", "B", "C", "D", "E", "F"]) {
    if (dryRun) {
      const existing = await phaseModel.findOne({ code: `PHASE_${letter}` }).select("_id").lean();
      if (existing?._id) phaseIdByLetter.set(letter, existing._id as mongoose.Types.ObjectId);
    } else {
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
  }
  console.log(`✅ Phases ready: ${[...phaseIdByLetter.keys()].join(", ")}`);

  // 4. Load all existing ingredients and build dedupe index
  const allIngredients = await ingredientModel
    .find({})
    .select("_id commercialName inciName internalCode categoryId originSource certifications usageGuidelines")
    .lean();

  const ingByNormCommercial = new Map<string, (typeof allIngredients)[number]>();
  const ingByNormInci = new Map<string, (typeof allIngredients)[number]>();
  const ingredientsByCatId = new Map<string, (typeof allIngredients)[number][]>();

  const indexIngredient = (ing: (typeof allIngredients)[number]) => {
    const cNorm = normalizeKey(ing.commercialName);
    const iNorm = normalizeKey(ing.inciName);
    if (cNorm && !ingByNormCommercial.has(cNorm)) ingByNormCommercial.set(cNorm, ing);
    if (iNorm && !ingByNormInci.has(iNorm)) ingByNormInci.set(iNorm, ing);
    const cid = String(ing.categoryId);
    if (!ingredientsByCatId.has(cid)) ingredientsByCatId.set(cid, []);
    const list = ingredientsByCatId.get(cid)!;
    if (!list.some((x) => String(x._id) === String(ing._id))) {
      list.push(ing);
    }
  };

  for (const ing of allIngredients) indexIngredient(ing);
  console.log(`✅ Loaded ${allIngredients.length} existing Ingredients from MongoDB`);

  const findExistingIngredient = (rawName: string) => {
    const norm = normalizeKey(rawName);
    if (ingByNormCommercial.has(norm)) return ingByNormCommercial.get(norm)!;
    if (ingByNormInci.has(norm)) return ingByNormInci.get(norm)!;

    const parenMatch = rawName.match(/^([^(]+)\(([^)]+)\)/);
    if (parenMatch) {
      const mainNorm = normalizeKey(parenMatch[1]);
      const innerNorm = normalizeKey(parenMatch[2]);
      if (ingByNormCommercial.has(mainNorm)) return ingByNormCommercial.get(mainNorm)!;
      if (ingByNormInci.has(mainNorm)) return ingByNormInci.get(mainNorm)!;
      if (ingByNormCommercial.has(innerNorm)) return ingByNormCommercial.get(innerNorm)!;
      if (ingByNormInci.has(innerNorm)) return ingByNormInci.get(innerNorm)!;
    }

    const def = BASE_INGREDIENT_DEFS[norm];
    if (def) {
      for (const alias of def.aliases) {
        const aNorm = normalizeKey(alias);
        if (ingByNormCommercial.has(aNorm)) return ingByNormCommercial.get(aNorm)!;
        if (ingByNormInci.has(aNorm)) return ingByNormInci.get(aNorm)!;
      }
    }
    return null;
  };

  const resolveOrCreateDirectIngredient = async (rawName: string) => {
    const existing = findExistingIngredient(rawName);
    if (existing) {
      return {
        _id: existing._id as mongoose.Types.ObjectId,
        categoryId: existing.categoryId as mongoose.Types.ObjectId,
        commercialName: existing.commercialName,
      };
    }

    const norm = normalizeKey(rawName);
    const def = BASE_INGREDIENT_DEFS[norm];
    if (!def) {
      throw new Error(`Could not resolve direct ingredient "${rawName}" in MongoDB.`);
    }

    const catId =
      resolveCategoryId(def.categoryHint) ||
      categoryIdByCode.get(def.fallbackCategoryCode.toUpperCase());
    if (!catId) {
      throw new Error(`Category not found for missing base ingredient "${rawName}".`);
    }

    if (dryRun) {
      console.log(`   [DRY-RUN] Would create missing base ingredient: "${def.commercialName}"`);
      return {
        _id: new mongoose.Types.ObjectId(),
        categoryId: catId,
        commercialName: def.commercialName,
      };
    }

    const created = await ingredientModel.findOneAndUpdate(
      { internalCode: def.internalCode },
      {
        $setOnInsert: {
          commercialName: def.commercialName,
          inciName: def.inciName,
          categoryId: catId,
          internalCode: def.internalCode,
          primaryFunction: def.primaryFunction,
          technicalDescription: def.technicalDescription,
          keyBenefits: [],
          usageGuidelines: {
            minPercentage: def.minPercentage,
            maxPercentage: def.maxPercentage,
            defaultPercentage: def.defaultPercentage,
            pHMin: def.pHMin,
            pHMax: def.pHMax,
            tempStabilityValue: def.tempStabilityValue,
            solubility: def.solubility,
          },
          originSource: def.originSource,
          compatibilityScore: 100,
          certifications: def.certifications,
          createdBy,
        },
      },
      { upsert: true, returnDocument: "after", runValidators: true, setDefaultsOnInsert: true }
    );

    const leanCreated = created.toObject() as any;
    indexIngredient(leanCreated);
    console.log(`   ➕ Created missing base ingredient (no duplicate): "${def.commercialName}" (${created._id})`);
    return {
      _id: created._id as mongoose.Types.ObjectId,
      categoryId: created.categoryId as mongoose.Types.ObjectId,
      commercialName: created.commercialName,
    };
  };

  // 5. Seed all 18 Templates with template-wide ingredient deduplication
  const MAX_INGREDIENTS_PER_CATEGORY = 35;
  const summary: {
    name: string;
    pkg: string;
    phases: number;
    totalIngs: number;
    deduped: number;
    rules: number;
  }[] = [];

  for (const tpl of rawTemplates) {
    const pkg = resolvePackage(tpl.packageName || tpl.category, allPackages as any);
    const isOrganic = normalizeKey(tpl.category).includes("organic");

    // Pass 1: Reserve all explicit base ingredients across ALL phases of this template
    // (dedupe by BOTH _id and normalized commercialName so DB duplicate docs never appear twice)
    const templateUsedIngIds = new Set<string>();
    const templateUsedIngNames = new Set<string>();
    const explicitByPhase: {
      resolved: { _id: mongoose.Types.ObjectId; categoryId: mongoose.Types.ObjectId; commercialName: string };
      minPercentage: number;
      maxPercentage: number;
      isRequired: boolean;
      isQsBase: boolean;
    }[][] = [];

    for (const p of tpl.phases || []) {
      const list: (typeof explicitByPhase)[number] = [];
      for (const rawIng of p.ingredients || []) {
        const resolved = await resolveOrCreateDirectIngredient(rawIng.ingredientId);
        const idStr = resolved._id.toString();
        const nameKey = normalizeKey(resolved.commercialName);
        if (templateUsedIngIds.has(idStr) || (nameKey && templateUsedIngNames.has(nameKey))) continue;
        templateUsedIngIds.add(idStr);
        if (nameKey) templateUsedIngNames.add(nameKey);

        const minPct = clampPct(rawIng.minPercentage, 0);
        const maxPct = Math.max(minPct, clampPct(rawIng.maxPercentage, 100));
        const isQsBase = Boolean(rawIng.isQsBase);
        list.push({
          resolved,
          minPercentage: minPct,
          maxPercentage: maxPct,
          isRequired: Boolean(rawIng.isRequired) || isQsBase,
          isQsBase,
        });
      }
      explicitByPhase.push(list);
    }

    // Pass 2: Build phases with deduplicated allowedCategories & deduplicated ingredients
    let dedupedCount = 0;
    const mappedPhases = (tpl.phases || []).map((p, idx) => {
      const phaseLetter = extractPhaseLetter(p.phaseName, idx);
      const phaseObjId = phaseIdByLetter.get(phaseLetter);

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
        const minItems = Math.max(0, rawAc.minItems ?? 0);
        const maxItems = Math.max(1, rawAc.maxItems ?? 1);
        const minPct = clampPct(rawAc.minPercentage, 0);
        const maxPct = Math.max(minPct, clampPct(rawAc.maxPercentage, 100));
        const minPerItem = clampPct(rawAc.minPercentagePerItem, 0);
        const maxPerItem = Math.max(minPerItem, clampPct(rawAc.maxPercentagePerItem, maxPct));

        const existing = mergedAllowedMap.get(key);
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
          existing.minPercentage = clampPct(existing.minPercentage + minPct, 0);
          existing.maxPercentage = clampPct(existing.maxPercentage + maxPct, 100);
          existing.minPercentagePerItem = Math.min(existing.minPercentagePerItem, minPerItem);
          existing.maxPercentagePerItem = Math.max(existing.maxPercentagePerItem, maxPerItem);
        }
      }

      const mappedIngredients: {
        ingredientId: mongoose.Types.ObjectId;
        minPercentage: number;
        maxPercentage: number;
        isRequired: boolean;
        isQsBase: boolean;
      }[] = [];

      // Add explicit base ingredients first & ensure their categoryId is in allowedCategories
      for (const exp of explicitByPhase[idx] || []) {
        mappedIngredients.push({
          ingredientId: exp.resolved._id,
          minPercentage: exp.minPercentage,
          maxPercentage: exp.maxPercentage,
          isRequired: exp.isRequired,
          isQsBase: exp.isQsBase,
        });

        const directCatKey = exp.resolved.categoryId.toString();
        if (!mergedAllowedMap.has(directCatKey)) {
          mergedAllowedMap.set(directCatKey, {
            categoryId: exp.resolved.categoryId,
            minItems: exp.isRequired ? 1 : 0,
            maxItems: 2,
            minPercentage: exp.isRequired ? exp.minPercentage : 0,
            maxPercentage: exp.maxPercentage,
            minPercentagePerItem: exp.minPercentage,
            maxPercentagePerItem: exp.maxPercentage,
          });
        }
      }

      // Expand allowedCategories into phase.ingredients with ZERO duplicates across template
      for (const ac of mergedAllowedMap.values()) {
        const catIngs = ingredientsByCatId.get(ac.categoryId.toString()) || [];
        const sortedCatIngs = [...catIngs].sort((a, b) => {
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
          const idStr = String(ing._id);
          const nameKey = normalizeKey(ing.commercialName);
          if (
            templateUsedIngIds.has(idStr) ||
            (nameKey && templateUsedIngNames.has(nameKey))
          ) {
            dedupedCount++;
            continue;
          }
          templateUsedIngIds.add(idStr);
          if (nameKey) templateUsedIngNames.add(nameKey);
          addedForCat++;

          mappedIngredients.push({
            ingredientId: ing._id as mongoose.Types.ObjectId,
            minPercentage: ac.minPercentagePerItem,
            maxPercentage: Math.max(ac.minPercentagePerItem, ac.maxPercentagePerItem),
            isRequired: false,
            isQsBase: false,
          });
        }
      }

      const maxItems = Math.max(1, p.maxItems ?? 1);
      const minItems = Math.min(maxItems, Math.max(0, p.minItems ?? 0));
      const minPct = clampPct(p.minPercentage, 0);
      const maxPct = Math.max(minPct, clampPct(p.maxPercentage, 100));

      return {
        ...(phaseObjId ? { phaseId: phaseObjId } : {}),
        phaseName: buildDescriptivePhaseName(p, phaseLetter),
        minPercentage: minPct,
        maxPercentage: maxPct,
        minItems,
        maxItems,
        allowedCategories: [...mergedAllowedMap.values()],
        ingredients: mappedIngredients,
      };
    });

    // Pass 3: Map compatibilityRules to real MongoDB IngredientCategory ObjectIds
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
      if (!condId) {
        console.warn(
          `⚠️  Unmapped rule conditionCategory "${r.conditionCategory}" in "${tpl.templateName}"`
        );
        continue;
      }

      if (r.ruleType === "REQUIRE_CATEGORY") {
        const reqId = resolveCategoryId(r.requiredCategory);
        if (!reqId || reqId.equals(condId)) continue;
        mappedRules.push({
          ruleType: r.ruleType,
          conditionCategory: condId,
          requiredCategory: reqId,
          errorMessage: r.errorMessage.trim(),
          severity: r.severity || "error",
        });
      } else if (r.ruleType === "RESTRICT_COMBINATION") {
        const restId = resolveCategoryId(r.restrictedCategory);
        if (!restId || restId.equals(condId)) continue;
        mappedRules.push({
          ruleType: r.ruleType,
          conditionCategory: condId,
          restrictedCategory: restId,
          errorMessage: r.errorMessage.trim(),
          severity: r.severity || "error",
        });
      } else if (r.ruleType === "REQUIRE_PHASE" && r.requiredPhaseName) {
        mappedRules.push({
          ruleType: r.ruleType,
          conditionCategory: condId,
          requiredPhaseName: r.requiredPhaseName.trim(),
          errorMessage: r.errorMessage.trim(),
          severity: r.severity || "error",
        });
      }
    }

    if (!dryRun) {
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
    }

    const totalIngs = mappedPhases.reduce((acc, ph) => acc + ph.ingredients.length, 0);
    summary.push({
      name: tpl.templateName,
      pkg: pkg.name,
      phases: mappedPhases.length,
      totalIngs,
      deduped: dedupedCount,
      rules: mappedRules.length,
    });
  }

  console.log(`\n✅ ${dryRun ? "Dry-run verified" : "Seeded"} ${summary.length} Formula Templates:`);
  for (const item of summary) {
    console.log(
      `   • ${item.name} -> [${item.pkg}] | phases: ${item.phases} | unique ings: ${item.totalIngs} (deduped: ${item.deduped}) | rules: ${item.rules}`
    );
  }

  console.log(`\n🎉 Done!`);
  await mongoose.disconnect();
  process.exit(0);
}

run().catch((err) => {
  console.error("❌ Seed failed:", err);
  process.exit(1);
});
