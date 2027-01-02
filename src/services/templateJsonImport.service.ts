import mongoose from "mongoose";
import { ingredientCategoryModel } from "../modules/DB/models/ingredientCategory.model.js";
import { phaseModel } from "../modules/DB/models/phase.model.js";
import { ingredientModel } from "../modules/DB/models/ingredient.model.js";
import {
  formulaTemplateModel,
  type RuleSeverity,
  type RuleType,
} from "../modules/DB/models/formulaTemplate.model.js";
import { subscriptionPackageModel } from "../modules/DB/models/subscriptionPackage.model.js";
import { memoryCache } from "../utilites/cache/memoryCache.js";
import { BadRequestException } from "../utilites/response/response.js";
import { sanitizePayload } from "../utilites/security/inputGuards.js";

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

function clampPct(val: unknown, fallback = 0): number {
  const n = Number(val);
  if (Number.isNaN(n)) return fallback;
  return Math.max(0, Math.min(100, Number(n.toFixed(4))));
}

function extractPhaseLetter(phaseName: string, idx: number): string {
  const match = String(phaseName || "").match(/phase\s*([a-z])/i);
  if (match?.[1]) return match[1].toUpperCase();
  return String.fromCharCode(65 + Math.min(idx, 25));
}

function buildDescriptivePhaseName(p: any, letter: string, catNameById: Map<string, string>, ingNameById: Map<string, string>): string {
  const raw = String(p.phaseName || `Phase ${letter}`).trim();
  if (/[—–-]/.test(raw) && raw.length > 10) return raw;

  const labels: string[] = [];
  const pushUnique = (label: string) => {
    const clean = String(label || "").trim();
    if (!clean) return;
    if (!labels.some((x) => x.toLowerCase() === clean.toLowerCase())) {
      labels.push(clean);
    }
  };

  for (const ing of p.ingredients || []) {
    const rawId = String(ing.ingredientId || "");
    pushUnique(ingNameById.get(rawId) || rawId);
  }

  for (const ac of p.allowedCategories || []) {
    const rawCat = String(ac.categoryId || "");
    const displayCat = catNameById.get(rawCat) || rawCat;
    const norm = normalizeKey(displayCat);
    if (norm === "water alternatives" && labels.some((l) => l.toLowerCase() === "water")) {
      continue;
    }
    if ((norm === "chelating agent" || norm === "chelating agents") && labels.length >= 2) {
      continue;
    }
    pushUnique(displayCat);
  }

  if (labels.length === 0) return raw;
  const shown = labels.slice(0, 3);
  const title =
    shown.length === 1
      ? shown[0]
      : `${shown.slice(0, -1).join(", ")} & ${shown[shown.length - 1]}`;
  return `Phase ${letter} — ${title}`;
}

const CATEGORY_NAME_TO_CODE: Record<string, string> = {
  // Shared Skincare / Haircare / Organic
  "water": "CAT_WATER",
  "water and water alternatives": "CAT_WATER_WATER_ALTERNATIVES",
  "water alternatives": "CAT_WATER_ALTERNATIVES",
  "chelating agent": "CAT_CHELATING_AGENT",
  "chelating agents": "CAT_CHELATING_AGENTS",
  "actives": "CAT_ACTIVES",
  "added extras extracts": "CAT_ADDED_EXTRAS_EXTRACTS",
  "humectant": "CAT_HUMECTANT",
  "gum polymer": "CAT_GUM_POLYMER",
  "gum rheology modifier": "CAT_GUM_RHEOLOGY_MODIFIER",
  "gum thickener": "CAT_GUM_THICKENER",
  "solubilizer": "CAT_SOLUBILISER",
  "essential oil fragrance": "CAT_ESSENTIAL_OIL_FRAGRANCE",
  "fragrance flavour essential oil": "CAT_FRAGRANCE_FLAVOUR_ESSENTIAL_OIL",
  "flavour": "CAT_FLAVOUR",
  "antioxidant": "CAT_ANTIOXIDANT",
  "preservative": "CAT_PRESERVATIVE",
  "anionic emulsifier": "CAT_ANIONIC_EMULSIFIER",
  "cationic emulsifier": "CAT_CATIONIC_EMULSIFIER",
  "non ionic emulsifier high hlb": "CAT_NON_IONIC_EMULSIFIER_HIGH_HLB",
  "non ionic emulsifier low hlb": "CAT_NON_IONIC_EMULSIFIER_LOW_HLB",
  "polymeric emulsifier": "CAT_POLYMERIC_EMULSIFIER",
  "pre blended emulsifier": "CAT_PRE_BLENDED_EMULSIFIER",
  "consistency factor": "CAT_CONSISTENCY_FACTOR",
  "lipids oils and butters": "CAT_LIPIDS_OILS_BUTTERS",
  "lipid base oil based products": "CAT_LIPID_BASE_OIL_BASED_PRODUCTS",
  "lipid base body balms": "CAT_LIPID_BASE_BODY_BALMS",
  "lipid base lip balm": "CAT_LIPID_BASE_LIP_BALM",
  "anionic primary surfactant": "CAT_ANIONIC_PRIMARY_SURFACTANT",
  "amphoteric secondary surfactant": "CAT_AMPHOTERIC_SECONDARY_SURFACTANT",
  "non ionic tertiary surfactant mildness additive": "CAT_NON_IONIC_TERTIARY_SURFACTANT_MILDNE",
  "pre blended surfactant": "CAT_PRE_BLENDED_SURFACTANT",
  "superfatting agent": "CAT_SUPERFATTING_AGENT",
  "polyquaternium agent": "CAT_POLYQUATERNIUM_AGENT",
  "hair styling agent": "CAT_HAIR_STYLING_AGENT",
  "styling polymer": "CAT_STYLING_POLYMER",
  "clay or charcoal": "CAT_CLAY_OR_CHARCOAL",
  "abrasive agent": "CAT_ABRASIVE_AGENT",
  "shimmery mica": "CAT_SHIMMERY_MICA",
  "zinc oxide or calamine": "CAT_ZINC_OXIDE_OR_CALAMINE",
  "buffer system": "CAT_BUFFER_SYSTEM",
  "melt and pour soap base": "CAT_SOAP_BASE",
  // Makeup specific
  "mica and colorants": "CAT_MICA_COLOURANTS",
  "effects pigments": "CAT_EFFECTS_PIGMENTS",
  "instant colorant": "CAT_INSTANT_COLOURANT",
  "lip gloss stick base": "CAT_LIP_GLOSS_STICK_BASE",
  "lipid stick base": "CAT_LIPID_STICK_BASE",
  "oil solvent stable": "CAT_OIL_SOLVENT_STABLE",
  "powder base": "CAT_POWDER_BASE",
  "powder texturisers": "CAT_POWDER_TEXTURISERS",
  "powder texturizers": "CAT_POWDER_TEXTURISERS",
  "binders": "CAT_BINDERS",
  "water proofing agent": "CAT_WATER_PROOFING_AGENT",
  "waterproofing agent": "CAT_WATER_PROOFING_AGENT",
  "stabilizing agent oil compatible": "CAT_STABILISING_AGENT_OIL_COMPATIBLE",
  "ph adjusters": "PH",
};

const CATEGORY_FALLBACK_CODES: Record<string, string[]> = {
  "gum polymer": ["CAT_GUM_POLYMER", "CAT_GUM_RHEOLOGY_MODIFIER", "CAT_GUM_THICKENER"],
  "gum thickener": ["CAT_GUM_THICKENER", "CAT_GUM_POLYMER"],
  "chelating agent": ["CAT_CHELATING_AGENT", "CAT_CHELATING_AGENTS"],
  "chelating agents": ["CAT_CHELATING_AGENTS", "CAT_CHELATING_AGENT"],
  "shimmery mica": ["CAT_SHIMMERY_MICA", "CAT_MICA_COLOURANTS"],
  "anionic emulsifier": ["CAT_ANIONIC_EMULSIFIER", "CAT_PRE_BLENDED_EMULSIFIER"],
};

const INGREDIENT_ALIASES: Record<string, string[]> = {
  "water": ["water", "aqua", "purified water", "distilled water", "deionized water"],
  "caprylic capric triglyerides": [
    "caprylic capric triglyerides",
    "caprylic capric triglycerides",
    "caprylic capric triglyceride",
  ],
  "caprylic capric triglycerides": [
    "caprylic capric triglycerides",
    "caprylic capric triglyerides",
    "caprylic capric triglyceride",
  ],
};

function resolvePackageForCategory(
  categoryOrPkgName: string,
  allPackages: { _id: mongoose.Types.ObjectId; name: string; description?: string }[]
) {
  const norm = normalizeKey(categoryOrPkgName);
  const scored = allPackages.map((pkg) => {
    const name = normalizeKey(pkg.name);
    const desc = normalizeKey(pkg.description);
    let score = 0;

    if (name === norm && name.includes("pro")) score += 150;
    else if (norm.includes("makeup") || norm.includes("color") || norm.includes("lip")) {
      if (name.includes("makeup") && name.includes("pro")) score += 130;
      else if (name.includes("makeup")) score += 100;
    } else if (norm.includes("organic")) {
      if (name === "organic cosmetics pro") score += 130;
      else if (name.includes("organic") && name.includes("pro")) score += 115;
      else if (name.includes("organic")) score += 90;
      else if (desc.includes("organic")) score += 30;
    } else if (norm.includes("skin") || norm.includes("hair")) {
      if (name.includes("skin") && name.includes("hair") && name.includes("pro")) score += 130;
      else if (name.includes("skin") && name.includes("hair")) score += 105;
      else if (name.includes("pro") && (name.includes("skin") || name.includes("hair"))) score += 90;
      else if ((name.includes("skin") || name.includes("hair")) && !name.includes("organic")) score += 60;
    }
    return { pkg, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored[0] && scored[0].score > 0 ? scored[0].pkg : null;
}

function autoParsePhFromText(description?: string, methodSteps?: string[]): { min?: number; max?: number } {
  const text = `${description || ""} ${(methodSteps || []).join(" ")}`;
  const match = text.match(/pH[^0-9]{0,25}(\d+(?:\.\d+)?)\s*[-–to]+\s*(\d+(?:\.\d+)?)/i);
  if (!match) return {};
  const min = parseFloat(match[1]!);
  const max = parseFloat(match[2]!);
  if (!Number.isNaN(min) && !Number.isNaN(max) && min >= 0 && max <= 14 && min <= max) {
    return { min, max };
  }
  return {};
}

export interface ImportJsonOptions {
  payload: any;
  dryRun: boolean;
  overridePackageId?: string | undefined;
  createdBy: mongoose.Types.ObjectId;
}

export interface ImportedTemplateReport {
  templateName: string;
  category: string;
  formulaType: string;
  packageName: string;
  packageId: string;
  action: "create" | "update" | "error";
  phasesCount: number;
  uniqueIngredientsCount: number;
  requiredIngredientsCount: number;
  rulesCount: number;
  methodStepsCount: number;
  targetPhMin: number | null;
  targetPhMax: number | null;
  hasElectrolytes: boolean;
  excludedCount: number;
  warnings: string[];
  errors: string[];
}

export async function importTemplatesFromJson(opts: ImportJsonOptions) {
  const { payload, dryRun, overridePackageId, createdBy } = opts;

  if (!payload || typeof payload !== "object") {
    throw new BadRequestException("Invalid JSON payload: expected a JSON object or array.");
  }

  // Strip any prototype-pollution / NoSQL operator keys & cap nesting depth
  sanitizePayload(payload, 0, 12);

  let rawTemplates: any[] = [];
  if (Array.isArray(payload)) {
    rawTemplates = payload;
  } else if (payload && Array.isArray(payload.templates)) {
    rawTemplates = payload.templates;
  } else if (payload && typeof payload === "object" && payload.templateName) {
    rawTemplates = [payload];
  }

  if (rawTemplates.length === 0) {
    throw new BadRequestException(
      "JSON file contains no templates. Expected { \"templates\": [...] } or an array of templates."
    );
  }

  if (rawTemplates.length > 100) {
    throw new BadRequestException("Maximum 100 templates allowed per single JSON upload.");
  }

  if (overridePackageId && !/^[a-fA-F0-9]{24}$/.test(String(overridePackageId))) {
    throw new BadRequestException("Invalid overridePackageId format.");
  }

  const [allPackages, allCategories, allPhases, allIngredients, existingTemplates] = await Promise.all([
    subscriptionPackageModel.find({}).select("_id name description").lean(),
    ingredientCategoryModel.find({}).select("_id code name").lean(),
    phaseModel.find({}).select("_id code name").lean(),
    ingredientModel
      .find({})
      .select("_id commercialName inciName internalCode categoryId originSource certifications usageGuidelines chemistry")
      .lean(),
    formulaTemplateModel.find({}).select("_id templateName packageId").lean(),
  ]);

  const existingTplById = new Map<string, { _id: any }>();
  const existingTplByPkgAndName = new Map<string, { _id: any }>();
  for (const t of existingTemplates) {
    existingTplById.set(String(t._id), { _id: t._id });
    if (t.packageId && t.templateName) {
      existingTplByPkgAndName.set(`${String(t.packageId)}::${t.templateName}`, { _id: t._id });
    }
  }

  const overridePkg = overridePackageId
    ? allPackages.find((p) => String(p._id) === String(overridePackageId)) || null
    : null;

  const categoryIdByCode = new Map<string, mongoose.Types.ObjectId>();
  const categoryIdByNormName = new Map<string, mongoose.Types.ObjectId>();
  const categoryByIdStr = new Map<string, (typeof allCategories)[number]>();
  const catNameByIdStr = new Map<string, string>();
  for (const c of allCategories) {
    const id = c._id as mongoose.Types.ObjectId;
    categoryByIdStr.set(String(id), c);
    catNameByIdStr.set(String(id), c.name);
    if (c.code) categoryIdByCode.set(c.code.toUpperCase(), id);
    if (c.name) categoryIdByNormName.set(normalizeKey(c.name), id);
  }

  const resolveCategoryId = (rawRef?: string): mongoose.Types.ObjectId | null => {
    if (!rawRef) return null;
    const trimmed = String(rawRef).trim();
    if (mongoose.Types.ObjectId.isValid(trimmed) && trimmed.length === 24 && categoryByIdStr.has(trimmed)) {
      return categoryByIdStr.get(trimmed)!._id as mongoose.Types.ObjectId;
    }
    if (categoryIdByCode.has(trimmed.toUpperCase())) {
      return categoryIdByCode.get(trimmed.toUpperCase())!;
    }
    const norm = normalizeKey(trimmed);
    if (categoryIdByNormName.has(norm)) return categoryIdByNormName.get(norm)!;
    const mappedCode = CATEGORY_NAME_TO_CODE[norm];
    if (mappedCode && categoryIdByCode.has(mappedCode.toUpperCase())) {
      return categoryIdByCode.get(mappedCode.toUpperCase())!;
    }
    for (const fc of CATEGORY_FALLBACK_CODES[norm] || []) {
      if (categoryIdByCode.has(fc.toUpperCase())) {
        return categoryIdByCode.get(fc.toUpperCase())!;
      }
    }
    return null;
  };

  // Ensure Phases A–F exist
  const phaseIdByLetter = new Map<string, mongoose.Types.ObjectId>();
  for (const ph of allPhases) {
    const m = String(ph.code || ph.name || "").match(/PHASE_([A-Z])|^Phase\s+([A-Z])$/i);
    const letter = (m?.[1] || m?.[2])?.toUpperCase();
    if (letter) phaseIdByLetter.set(letter, ph._id as mongoose.Types.ObjectId);
  }
  for (const letter of ["A", "B", "C", "D", "E", "F"]) {
    if (!phaseIdByLetter.has(letter) && !dryRun) {
      const createdPh = await phaseModel.findOneAndUpdate(
        { code: `PHASE_${letter}` },
        {
          $setOnInsert: {
            name: `Phase ${letter}`,
            code: `PHASE_${letter}`,
            description: `Formulation Phase ${letter}`,
            createdBy,
          },
        },
        { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
      );
      phaseIdByLetter.set(letter, createdPh._id as mongoose.Types.ObjectId);
    }
  }

  // Build ingredient lookup indexes
  const ingByIdStr = new Map<string, (typeof allIngredients)[number]>();
  const ingNameByIdStr = new Map<string, string>();
  const ingByNormCommercial = new Map<string, (typeof allIngredients)[number]>();
  const ingByNormInci = new Map<string, (typeof allIngredients)[number]>();
  const ingsByNormKey = new Map<string, (typeof allIngredients)[number][]>();
  const ingredientsByCatId = new Map<string, (typeof allIngredients)[number][]>();

  for (const ing of allIngredients) {
    const idStr = String(ing._id);
    ingByIdStr.set(idStr, ing);
    ingNameByIdStr.set(idStr, ing.commercialName);
    const cNorm = normalizeKey(ing.commercialName);
    const iNorm = normalizeKey(ing.inciName);
    if (cNorm) {
      if (!ingByNormCommercial.has(cNorm)) ingByNormCommercial.set(cNorm, ing);
      if (!ingsByNormKey.has(cNorm)) ingsByNormKey.set(cNorm, []);
      ingsByNormKey.get(cNorm)!.push(ing);
    }
    if (iNorm) {
      if (!ingByNormInci.has(iNorm)) ingByNormInci.set(iNorm, ing);
      if (iNorm !== cNorm) {
        if (!ingsByNormKey.has(iNorm)) ingsByNormKey.set(iNorm, []);
        ingsByNormKey.get(iNorm)!.push(ing);
      }
    }
    const cid = String(ing.categoryId);
    if (!ingredientsByCatId.has(cid)) ingredientsByCatId.set(cid, []);
    ingredientsByCatId.get(cid)!.push(ing);
  }

  const resolveDirectIngredient = (rawRef: string) => {
    const trimmed = String(rawRef || "").trim();
    if (!trimmed) return null;
    if (mongoose.Types.ObjectId.isValid(trimmed) && trimmed.length === 24 && ingByIdStr.has(trimmed)) {
      return ingByIdStr.get(trimmed)!;
    }
    const norm = normalizeKey(trimmed);
    const exact = ingByNormCommercial.get(norm) || ingByNormInci.get(norm);
    if (exact) return exact;

    const parenMatches = [...trimmed.matchAll(/\(([^)]+)\)/g)];
    const beforeParen = trimmed.split("(")[0];
    if (beforeParen) {
      const mNorm = normalizeKey(beforeParen);
      const hit = ingByNormCommercial.get(mNorm) || ingByNormInci.get(mNorm);
      if (hit) return hit;
    }
    for (const pm of parenMatches) {
      const innerNorm = normalizeKey(pm[1]);
      if (innerNorm.length >= 3) {
        const hit = ingByNormCommercial.get(innerNorm) || ingByNormInci.get(innerNorm);
        if (hit) return hit;
      }
    }

    for (const alias of INGREDIENT_ALIASES[norm] || []) {
      const aNorm = normalizeKey(alias);
      const hit = ingByNormCommercial.get(aNorm) || ingByNormInci.get(aNorm);
      if (hit) return hit;
    }
    return null;
  };

  const MAX_INGREDIENTS_PER_CATEGORY = 35;
  const reports: ImportedTemplateReport[] = [];
  const preparedUpserts: {
    filter: Record<string, any>;
    update: Record<string, any>;
    reportIndex: number;
  }[] = [];

  for (let tIdx = 0; tIdx < rawTemplates.length; tIdx++) {
    const tpl = rawTemplates[tIdx] || {};
    const warnings: string[] = [];
    const errors: string[] = [];

    const templateName = String(tpl.templateName || tpl.name || "").trim().slice(0, 200);
    const category = String(tpl.category || "Skincare").trim().slice(0, 80);
    const formulaType = String(tpl.formulaType || "Formulation").trim().slice(0, 100);

    if (!templateName) {
      errors.push(`Template #${tIdx + 1} is missing "templateName".`);
    }
    if (!Array.isArray(tpl.phases) || tpl.phases.length === 0) {
      errors.push(`"${templateName || `#${tIdx + 1}`}" has no phases.`);
    } else if (tpl.phases.length > 12) {
      errors.push(`"${templateName || `#${tIdx + 1}`}" exceeds maximum 12 phases.`);
    }
    if (Array.isArray(tpl.methodSteps) && tpl.methodSteps.length > 30) {
      errors.push(`"${templateName || `#${tIdx + 1}`}" exceeds maximum 30 methodSteps.`);
    }
    for (const phCheck of Array.isArray(tpl.phases) ? tpl.phases : []) {
      if (Array.isArray(phCheck?.allowedCategories) && phCheck.allowedCategories.length > 25) {
        errors.push(`"${templateName}": phase exceeds maximum 25 allowedCategories.`);
      }
      if (Array.isArray(phCheck?.ingredients) && phCheck.ingredients.length > 80) {
        errors.push(`"${templateName}": phase exceeds maximum 80 direct ingredients.`);
      }
    }

    // Resolve Package
    let pkg: { _id: any; name: string; description?: string } | null = overridePkg;
    if (!pkg && tpl.packageId && mongoose.Types.ObjectId.isValid(String(tpl.packageId)) && String(tpl.packageId).length === 24) {
      pkg = allPackages.find((p) => String(p._id) === String(tpl.packageId)) || null;
    }
    if (!pkg) {
      pkg = resolvePackageForCategory(tpl.packageName || category, allPackages as any);
    }
    if (!pkg) {
      errors.push(`Could not match Subscription Package for category "${category}". Select a Target Package explicitly.`);
    }

    // Target pH (explicit or auto-detected from description/methodSteps)
    const parsedPh = autoParsePhFromText(tpl.description, tpl.methodSteps);
    const targetPhMin =
      tpl.targetPhMin != null && !Number.isNaN(Number(tpl.targetPhMin))
        ? Number(tpl.targetPhMin)
        : parsedPh.min ?? null;
    const targetPhMax =
      tpl.targetPhMax != null && !Number.isNaN(Number(tpl.targetPhMax))
        ? Number(tpl.targetPhMax)
        : parsedPh.max ?? null;

    // Auto-detect hasElectrolytes if not explicitly provided
    let hasElectrolytes =
      typeof tpl.hasElectrolytes === "boolean" ? tpl.hasElectrolytes : false;
    if (typeof tpl.hasElectrolytes !== "boolean") {
      for (const p of tpl.phases || []) {
        for (const ac of p.allowedCategories || []) {
          const n = normalizeKey(ac.categoryId);
          if (
            n.includes("chelating") ||
            n.includes("anionic primary surfactant") ||
            n.includes("amphoteric")
          ) {
            hasElectrolytes = true;
          }
        }
        for (const ing of p.ingredients || []) {
          if (/ethyl ascorbic|niacinamide|pca|lactate|salt|willow bark|peptide/i.test(String(ing.ingredientId || ""))) {
            hasElectrolytes = true;
          }
        }
      }
    }

    // Resolve excludedIngredients
    const excludedIdSet = new Set<string>();
    const excludedObjIds: mongoose.Types.ObjectId[] = [];
    for (const rawEx of tpl.excludedIngredients || []) {
      const s = String(rawEx || "").trim();
      if (mongoose.Types.ObjectId.isValid(s) && s.length === 24 && ingByIdStr.has(s)) {
        if (!excludedIdSet.has(s)) {
          excludedIdSet.add(s);
          excludedObjIds.push(new mongoose.Types.ObjectId(s));
        }
      } else {
        const exNorm = normalizeKey(s);
        const matches = exNorm ? ingsByNormKey.get(exNorm) || [] : [];
        for (const ing of matches) {
          const sid = String(ing._id);
          if (!excludedIdSet.has(sid)) {
            excludedIdSet.add(sid);
            excludedObjIds.push(ing._id as mongoose.Types.ObjectId);
          }
        }
        if (matches.length === 0 && s) {
          warnings.push(`Excluded ingredient "${s}" not found in DB (skipped).`);
        }
      }
    }

    const isOrganic = normalizeKey(category).includes("organic");
    const templateUsedIngIds = new Set<string>();
    const templateUsedIngNames = new Set<string>();
    let requiredCount = 0;

    // Pass 1: Explicit ingredients
    const explicitByPhase: {
      resolved: (typeof allIngredients)[number];
      minPercentage: number;
      maxPercentage: number;
      isRequired: boolean;
      isQsBase: boolean;
    }[][] = [];

    for (const p of tpl.phases || []) {
      const list: (typeof explicitByPhase)[number] = [];
      for (const rawIng of p.ingredients || []) {
        const resolved = resolveDirectIngredient(rawIng.ingredientId);
        if (!resolved) {
          errors.push(
            `${p.phaseName || "Phase"}: Ingredient "${rawIng.ingredientId}" does not match any ingredient in DB.`
          );
          continue;
        }
        const idStr = String(resolved._id);
        const nameKey = normalizeKey(resolved.commercialName);
        if (templateUsedIngIds.has(idStr) || (nameKey && templateUsedIngNames.has(nameKey))) {
          continue;
        }
        templateUsedIngIds.add(idStr);
        if (nameKey) templateUsedIngNames.add(nameKey);

        const minPct = clampPct(rawIng.minPercentage, 0);
        const maxPct = Math.max(minPct, clampPct(rawIng.maxPercentage, 100));
        const isQsBase = Boolean(rawIng.isQsBase);
        const isRequired = Boolean(rawIng.isRequired) || isQsBase;
        if (isRequired) requiredCount++;

        list.push({
          resolved,
          minPercentage: minPct,
          maxPercentage: maxPct,
          isRequired,
          isQsBase,
        });
      }
      explicitByPhase.push(list);
    }

    // Pass 2: Build phases & expand allowedCategories
    const mappedPhases = (tpl.phases || []).map((p: any, idx: number) => {
      const phaseLetter = extractPhaseLetter(p.phaseName, idx);
      const phaseObjId = phaseIdByLetter.get(phaseLetter);
      const rawAllowedList = Array.isArray(p.allowedCategories) ? p.allowedCategories : [];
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
          errors.push(
            `${p.phaseName || `Phase ${phaseLetter}`}: Category "${rawAc.categoryId}" not found in DB.`
          );
          continue;
        }
        const key = catObjId.toString();
        expandableCatKeys.add(key);

        const minItems = Math.max(0, Number(rawAc.minItems ?? 0) || 0);
        const maxItems = Math.max(1, Number(rawAc.maxItems ?? 1) || 1);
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

      for (const exp of explicitByPhase[idx] || []) {
        mappedIngredients.push({
          ingredientId: exp.resolved._id as mongoose.Types.ObjectId,
          minPercentage: exp.minPercentage,
          maxPercentage: exp.maxPercentage,
          isRequired: exp.isRequired,
          isQsBase: exp.isQsBase,
        });

        if (hasExplicitAllowedCategories) {
          const directCatKey = String(exp.resolved.categoryId);
          const existingCat = mergedAllowedMap.get(directCatKey);
          if (!existingCat) {
            mergedAllowedMap.set(directCatKey, {
              categoryId: exp.resolved.categoryId as mongoose.Types.ObjectId,
              minItems: exp.isRequired ? 1 : 0,
              maxItems: 2,
              minPercentage: exp.isRequired ? exp.minPercentage : 0,
              maxPercentage: exp.maxPercentage,
              minPercentagePerItem: exp.minPercentage,
              maxPercentagePerItem: exp.maxPercentage,
            });
          } else {
            existingCat.maxItems += 1;
            existingCat.maxPercentage = clampPct(existingCat.maxPercentage + exp.maxPercentage, 100);
            existingCat.minPercentagePerItem = Math.min(existingCat.minPercentagePerItem, exp.minPercentage);
            existingCat.maxPercentagePerItem = Math.max(existingCat.maxPercentagePerItem, exp.maxPercentage);
          }
        }
      }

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
          if (hasElectrolytes && (ing as any).chemistry?.electrolyteSensitive) continue;
          if (
            targetPhMax !== null &&
            !(ing as any).chemistry?.phRole &&
            ing.usageGuidelines?.pHMin !== undefined &&
            ing.usageGuidelines.pHMin > targetPhMax
          ) {
            continue;
          }
          if (templateUsedIngIds.has(idStr) || (nameKey && templateUsedIngNames.has(nameKey))) {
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

      const maxItems = Math.max(1, Number(p.maxItems ?? 1) || 1);
      const minItems = Math.min(maxItems, Math.max(0, Number(p.minItems ?? 0) || 0));
      const minPct = clampPct(p.minPercentage, 0);
      const maxPct = Math.max(minPct, clampPct(p.maxPercentage, 100));

      return {
        ...(phaseObjId ? { phaseId: phaseObjId } : {}),
        phaseName: buildDescriptivePhaseName(p, phaseLetter, catNameByIdStr, ingNameByIdStr),
        minPercentage: minPct,
        maxPercentage: maxPct,
        minItems,
        maxItems,
        allowedCategories: [...mergedAllowedMap.values()],
        ingredients: mappedIngredients,
      };
    });

    // Pass 3: Compatibility Rules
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
        warnings.push(`Rule conditionCategory "${r.conditionCategory}" not found in DB (rule skipped).`);
        continue;
      }
      const errMsg = String(r.errorMessage || "").trim() || "Compatibility rule violated.";
      const sev: RuleSeverity = r.severity === "warning" ? "warning" : "error";

      if (r.ruleType === "REQUIRE_CATEGORY") {
        const reqId = resolveCategoryId(r.requiredCategory);
        if (!reqId) {
          warnings.push(`Rule requiredCategory "${r.requiredCategory}" not found in DB (rule skipped).`);
          continue;
        }
        if (reqId.equals(condId)) continue;
        mappedRules.push({
          ruleType: "REQUIRE_CATEGORY",
          conditionCategory: condId,
          requiredCategory: reqId,
          errorMessage: errMsg,
          severity: sev,
        });
      } else if (r.ruleType === "RESTRICT_COMBINATION") {
        const restId = resolveCategoryId(r.restrictedCategory);
        if (!restId) {
          warnings.push(`Rule restrictedCategory "${r.restrictedCategory}" not found in DB (rule skipped).`);
          continue;
        }
        if (restId.equals(condId)) continue;
        mappedRules.push({
          ruleType: "RESTRICT_COMBINATION",
          conditionCategory: condId,
          restrictedCategory: restId,
          errorMessage: errMsg,
          severity: sev,
        });
      } else if (r.ruleType === "REQUIRE_PHASE" && r.requiredPhaseName) {
        mappedRules.push({
          ruleType: "REQUIRE_PHASE",
          conditionCategory: condId,
          requiredPhaseName: String(r.requiredPhaseName).trim(),
          errorMessage: errMsg,
          severity: sev,
        });
      }
    }

    const cleanMethodSteps = Array.isArray(tpl.methodSteps)
      ? tpl.methodSteps
          .slice(0, 30)
          .map((s: any) => String(s || "").trim().slice(0, 1500))
          .filter(Boolean)
      : [];

    const rawTplId = String(tpl._id || tpl.id || "").trim();
    let existingDoc: { _id: any } | null = null;
    if (rawTplId && mongoose.isValidObjectId(rawTplId)) {
      existingDoc = existingTplById.get(rawTplId) || null;
    }
    if (!existingDoc && pkg && templateName) {
      existingDoc = existingTplByPkgAndName.get(`${String(pkg._id)}::${templateName}`) || null;
    }

    const uniqueIngredientsCount = mappedPhases.reduce(
      (acc: number, ph: any) => acc + ph.ingredients.length,
      0
    );

    const reportIdx = reports.length;
    reports.push({
      templateName: templateName || `Template #${tIdx + 1}`,
      category,
      formulaType,
      packageName: pkg?.name || "Unmatched",
      packageId: pkg ? String(pkg._id) : "",
      action: errors.length > 0 ? "error" : existingDoc ? "update" : "create",
      phasesCount: mappedPhases.length,
      uniqueIngredientsCount,
      requiredIngredientsCount: requiredCount,
      rulesCount: mappedRules.length,
      methodStepsCount: cleanMethodSteps.length,
      targetPhMin,
      targetPhMax,
      hasElectrolytes,
      excludedCount: excludedObjIds.length,
      warnings,
      errors,
    });

    if (errors.length === 0 && pkg) {
      preparedUpserts.push({
        reportIndex: reportIdx,
        filter: existingDoc ? { _id: existingDoc._id } : { templateName, packageId: pkg._id },
        update: {
          $set: {
            templateName,
            category,
            formulaType,
            packageId: pkg._id,
            description: String(tpl.description || "").trim(),
            ...(targetPhMin !== null ? { targetPhMin } : {}),
            ...(targetPhMax !== null ? { targetPhMax } : {}),
            hasElectrolytes,
            excludedIngredients: excludedObjIds,
            phases: mappedPhases,
            compatibilityRules: mappedRules,
            methodSteps: cleanMethodSteps,
            activeStatus: tpl.activeStatus ?? true,
            createdBy,
          },
          $setOnInsert: {
            isFreeTrial: Boolean(tpl.isFreeTrial ?? false),
          },
        },
      });
    }
  }

  const totalErrors = reports.reduce((s, r) => s + r.errors.length, 0);
  const totalWarnings = reports.reduce((s, r) => s + r.warnings.length, 0);

  if (!dryRun) {
    if (totalErrors > 0) {
      throw new BadRequestException(
        `Import blocked due to ${totalErrors} schema/reference error(s). Review the Preview report first.`
      );
    }

    if (preparedUpserts.length > 0) {
      await formulaTemplateModel.bulkWrite(
        preparedUpserts.map((item) => ({
          updateOne: {
            filter: item.filter,
            update: item.update,
            upsert: true,
          },
        }))
      );
    }
    memoryCache.invalidatePrefix("templates:");
  }

  return {
    dryRun,
    totalTemplates: reports.length,
    createdCount: reports.filter((r) => r.action === "create").length,
    updatedCount: reports.filter((r) => r.action === "update").length,
    errorTemplatesCount: reports.filter((r) => r.action === "error").length,
    totalErrors,
    totalWarnings,
    reports,
  };
}
