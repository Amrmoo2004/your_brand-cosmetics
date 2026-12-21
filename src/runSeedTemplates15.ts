import dotenv from "dotenv";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import mongoose from "mongoose";
import { ingredientCategoryModel } from "./modules/DB/models/ingredientCategory.model.js";
import { phaseModel } from "./modules/DB/models/phase.model.js";
import { ingredientModel } from "./modules/DB/models/ingredient.model.js";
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

interface RawTemplate15 {
  templateName: string;
  category: string;
  packageName?: string;
  formulaType: string;
  description?: string;
  targetPhMin?: number;
  targetPhMax?: number;
  hasElectrolytes?: boolean;
  excludedIngredients?: string[];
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
  "water": "CAT_WATER",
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
  "cationic emulsifier": "CAT_CATIONIC_EMULSIFIER",
  "non ionic emulsifier high hlb": "CAT_NON_IONIC_EMULSIFIER_HIGH_HLB",
  "non ionic emulsifier low hlb": "CAT_NON_IONIC_EMULSIFIER_LOW_HLB",
  "consistency factor": "CAT_CONSISTENCY_FACTOR",
  "lipids oils and butters": "CAT_LIPIDS_OILS_BUTTERS",
  "anionic primary surfactant": "CAT_ANIONIC_PRIMARY_SURFACTANT",
  "amphoteric secondary surfactant": "CAT_AMPHOTERIC_SECONDARY_SURFACTANT",
  "non ionic tertiary surfactant mildness additive": "CAT_NON_IONIC_TERTIARY_SURFACTANT_MILDNE",
  "superfatting agent": "CAT_SUPERFATTING_AGENT",
  "polyquaternium agent": "CAT_POLYQUATERNIUM_AGENT",
  "hair styling agent": "CAT_HAIR_STYLING_AGENT",
  "zinc oxide or calamine": "CAT_ZINC_OXIDE_OR_CALAMINE",
};

const CATEGORY_FALLBACK_CODES: Record<string, string[]> = {
  "gum polymer": ["CAT_GUM_POLYMER", "CAT_GUM_RHEOLOGY_MODIFIER"],
  "anionic emulsifier": ["CAT_ANIONIC_EMULSIFIER", "CAT_PRE_BLENDED_EMULSIFIER"],
};

const INGREDIENT_ALIASES: Record<string, string[]> = {
  "water": ["water", "aqua", "purified water", "distilled water", "deionized water"],
  "caprylic capric triglyerides": [
    "caprylic capric triglyerides",
    "caprylic capric triglycerides",
    "caprylic capric triglyceride",
  ],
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
      if (name === "organic cosmetics pro") score += 120;
      else if (name.includes("organic") && name.includes("pro")) score += 110;
      else if (name.includes("organic")) score += 90;
      else if (desc.includes("organic")) score += 30;
    } else if (norm.includes("makeup")) {
      if (name.includes("makeup") && name.includes("pro")) score += 120;
      else if (name.includes("makeup")) score += 90;
    } else if (norm.includes("skin") || norm.includes("hair")) {
      // Prefer the production "Skin & Hair Care Pro" package over legacy test packages
      if (name.includes("skin") && name.includes("hair") && name.includes("pro")) score += 120;
      else if (name.includes("skin") && name.includes("hair")) score += 100;
      else if (name.includes("pro") && (name.includes("skin") || name.includes("hair"))) score += 90;
      else if ((name.includes("skin") || name.includes("hair")) && !name.includes("organic")) score += 60;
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
    path.resolve(__dirname, "../data/templates_15_all_db_ready_final.json"),
  ].filter(Boolean) as string[];

  const jsonPath = candidatePaths.find((p) => fs.existsSync(p));
  if (!jsonPath) {
    console.error("❌ Could not find templates_15_all_db_ready_final.json. Pass --file <path>.");
    process.exit(1);
  }

  console.log(`\n🚀 Seeding 15 Cosmetic Formulation Templates`);
  console.log(`   File : ${jsonPath}`);
  console.log(`   Mode : ${dryRun ? "DRY RUN (no DB writes)" : "LIVE UPSERT"}\n`);

  const rawJson = JSON.parse(fs.readFileSync(jsonPath, "utf-8"));
  const rawTemplates: RawTemplate15[] = Array.isArray(rawJson.templates)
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

  // 2. Load all categories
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

  // 4. Load all existing ingredients and build lookup index
  const allIngredients = await ingredientModel
    .find({})
    .select("_id commercialName inciName internalCode categoryId originSource certifications usageGuidelines chemistry")
    .lean();

  const ingByNormCommercial = new Map<string, (typeof allIngredients)[number]>();
  const ingByNormInci = new Map<string, (typeof allIngredients)[number]>();
  const ingredientsByCatId = new Map<string, (typeof allIngredients)[number][]>();

  for (const ing of allIngredients) {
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
  }
  console.log(`✅ Loaded ${allIngredients.length} existing Ingredients from MongoDB`);

  const resolveDirectIngredient = (rawName: string) => {
    const norm = normalizeKey(rawName);
    const exact = ingByNormCommercial.get(norm) || ingByNormInci.get(norm);
    if (exact) {
      return {
        _id: exact._id as mongoose.Types.ObjectId,
        categoryId: exact.categoryId as mongoose.Types.ObjectId,
        commercialName: exact.commercialName,
      };
    }

    const parenMatch = rawName.match(/^([^(]+)\(([^)]+)\)/);
    if (parenMatch) {
      const mainNorm = normalizeKey(parenMatch[1]);
      const innerNorm = normalizeKey(parenMatch[2]);
      const match =
        ingByNormCommercial.get(mainNorm) ||
        ingByNormInci.get(mainNorm) ||
        ingByNormCommercial.get(innerNorm) ||
        ingByNormInci.get(innerNorm);
      if (match) {
        return {
          _id: match._id as mongoose.Types.ObjectId,
          categoryId: match.categoryId as mongoose.Types.ObjectId,
          commercialName: match.commercialName,
        };
      }
    }

    const aliases = INGREDIENT_ALIASES[norm] || [];
    for (const alias of aliases) {
      const aNorm = normalizeKey(alias);
      const match = ingByNormCommercial.get(aNorm) || ingByNormInci.get(aNorm);
      if (match) {
        return {
          _id: match._id as mongoose.Types.ObjectId,
          categoryId: match.categoryId as mongoose.Types.ObjectId,
          commercialName: match.commercialName,
        };
      }
    }

    throw new Error(`Could not resolve direct ingredient "${rawName}" in MongoDB.`);
  };

  // 5. Seed all 15 Templates with template-wide ingredient deduplication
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

    // Resolve optional excludedIngredients (by ObjectId or commercialName)
    const excludedIdSet = new Set<string>();
    const excludedObjIds: mongoose.Types.ObjectId[] = [];
    for (const rawEx of tpl.excludedIngredients || []) {
      if (mongoose.Types.ObjectId.isValid(rawEx) && rawEx.length === 24) {
        if (!excludedIdSet.has(rawEx)) {
          excludedIdSet.add(rawEx);
          excludedObjIds.push(new mongoose.Types.ObjectId(rawEx));
        }
      } else {
        const exNorm = normalizeKey(rawEx);
        for (const ing of allIngredients) {
          if (normalizeKey(ing.commercialName) === exNorm || normalizeKey(ing.inciName) === exNorm) {
            const sid = String(ing._id);
            if (!excludedIdSet.has(sid)) {
              excludedIdSet.add(sid);
              excludedObjIds.push(ing._id as mongoose.Types.ObjectId);
            }
          }
        }
      }
    }

    // Pass 1: Reserve all explicit base/required ingredients across ALL phases of this template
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
        const resolved = resolveDirectIngredient(rawIng.ingredientId);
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

    // Pass 2: Build phases
    let dedupedCount = 0;
    const mappedPhases = (tpl.phases || []).map((p, idx) => {
      const phaseLetter = extractPhaseLetter(p.phaseName, idx);
      const phaseObjId = phaseIdByLetter.get(phaseLetter);
      const rawAllowedList = p.allowedCategories || [];
      const hasExplicitAllowedCategories = rawAllowedList.length > 0;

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
      const expandableCatKeys = new Set<string>();

      for (const rawAc of rawAllowedList) {
        const catObjId = resolveCategoryId(rawAc.categoryId);
        if (!catObjId) {
          throw new Error(
            `Unmapped allowedCategory "${rawAc.categoryId}" in "${tpl.templateName}" / "${p.phaseName}"`
          );
        }
        const key = catObjId.toString();
        expandableCatKeys.add(key);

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

      // Add explicit ingredients first.
      // Only register their categories in allowedCategories when the phase uses allowedCategories
      // (so locked explicit-only phases like Organic Micellar Phase C or Baby Balm Phase B stay locked).
      for (const exp of explicitByPhase[idx] || []) {
        mappedIngredients.push({
          ingredientId: exp.resolved._id,
          minPercentage: exp.minPercentage,
          maxPercentage: exp.maxPercentage,
          isRequired: exp.isRequired,
          isQsBase: exp.isQsBase,
        });

        if (hasExplicitAllowedCategories) {
          const directCatKey = exp.resolved.categoryId.toString();
          const existingCat = mergedAllowedMap.get(directCatKey);
          if (!existingCat) {
            mergedAllowedMap.set(directCatKey, {
              categoryId: exp.resolved.categoryId,
              minItems: exp.isRequired ? 1 : 0,
              maxItems: 2,
              minPercentage: exp.isRequired ? exp.minPercentage : 0,
              maxPercentage: exp.maxPercentage,
              minPercentagePerItem: exp.minPercentage,
              maxPercentagePerItem: exp.maxPercentage,
            });
          } else {
            // Widen category bounds so selecting the explicit ingredient alongside optional items passes validation
            existingCat.maxItems += 1;
            existingCat.maxPercentage = clampPct(existingCat.maxPercentage + exp.maxPercentage, 100);
            existingCat.minPercentagePerItem = Math.min(
              existingCat.minPercentagePerItem,
              exp.minPercentage
            );
            existingCat.maxPercentagePerItem = Math.max(
              existingCat.maxPercentagePerItem,
              exp.maxPercentage
            );
          }
        }
      }

      // Expand ONLY categories declared in JSON allowedCategories into phase.ingredients
      for (const key of expandableCatKeys) {
        const ac = mergedAllowedMap.get(key);
        if (!ac) continue;
        const catIngs = ingredientsByCatId.get(key) || [];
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
          if (excludedIdSet.has(idStr)) continue;
          if (tpl.hasElectrolytes && (ing as any).chemistry?.electrolyteSensitive) continue;
          if (
            tpl.targetPhMax !== undefined &&
            ing.usageGuidelines?.pHMin !== undefined &&
            ing.usageGuidelines.pHMin > tpl.targetPhMax
          ) {
            continue;
          }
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
        throw new Error(
          `Unmapped rule conditionCategory "${r.conditionCategory}" in "${tpl.templateName}"`
        );
      }

      if (r.ruleType === "REQUIRE_CATEGORY") {
        const reqId = resolveCategoryId(r.requiredCategory);
        if (!reqId) {
          throw new Error(
            `Unmapped rule requiredCategory "${r.requiredCategory}" in "${tpl.templateName}"`
          );
        }
        if (reqId.equals(condId)) continue;
        mappedRules.push({
          ruleType: r.ruleType,
          conditionCategory: condId,
          requiredCategory: reqId,
          errorMessage: r.errorMessage.trim(),
          severity: r.severity || "error",
        });
      } else if (r.ruleType === "RESTRICT_COMBINATION") {
        const restId = resolveCategoryId(r.restrictedCategory);
        if (!restId) {
          throw new Error(
            `Unmapped rule restrictedCategory "${r.restrictedCategory}" in "${tpl.templateName}"`
          );
        }
        if (restId.equals(condId)) continue;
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
            ...(tpl.targetPhMin !== undefined ? { targetPhMin: tpl.targetPhMin } : {}),
            ...(tpl.targetPhMax !== undefined ? { targetPhMax: tpl.targetPhMax } : {}),
            ...(tpl.hasElectrolytes !== undefined ? { hasElectrolytes: tpl.hasElectrolytes } : {}),
            ...(excludedObjIds.length > 0 ? { excludedIngredients: excludedObjIds } : {}),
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
