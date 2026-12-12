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
  type OriginSource,
  type Solubility,
} from "./modules/DB/models/ingredient.model.js";
import { formulaTemplateModel } from "./modules/DB/models/formulaTemplate.model.js";
import { subscriptionPackageModel } from "./modules/DB/models/subscriptionPackage.model.js";
import { userModel } from "./modules/DB/models/user.model.js";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface AllowedPercentageRange {
  min: number;
  max: number;
}

interface RawIngredient {
  id: string;
  name: string;
  description?: string;
  allowedPercentageRange?: AllowedPercentageRange | null;
}

interface RawEntry {
  id: string;
  name: string;
  percentage?: string;
  dependencies?: string;
  allowedPercentageRange?: AllowedPercentageRange | null;
}

interface RawSection {
  id: string;
  name: string;
  phase: string;
  selectionType: "constant" | "single" | "multiple";
  minIngredients: number;
  maxIngredients: number;
  minPercentage: number;
  maxPercentage: number;
  defaultPercentage?: string | number;
  entries?: RawEntry[];
  ingredients: RawIngredient[];
}

interface RawCompleteFormulaSection {
  id: string;
  name: string;
  phase: string;
  selectedEntries?: RawEntry[];
}

interface RawCompleteFormula {
  totalPercentage?: string;
  ingredientCount?: number;
  methodText?: string | null;
  methodSteps?: string[];
  sections?: RawCompleteFormulaSection[];
}

interface RawTemplate {
  formula: {
    id: string;
    name: string;
    mandatoryIngredients?: unknown[];
  };
  methodText: string | null;
  sections: RawSection[];
  completeFormula?: RawCompleteFormula;
}

interface RawDataset {
  source: string;
  category: string;
  templateCount: number;
  templates: RawTemplate[];
}

function slugToCode(prefix: string, name: string): string {
  const cleaned = name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 36);
  return `${prefix}_${cleaned}`;
}

function inferCategoryIcon(sectionName: string): CategoryIcon {
  const n = sectionName.toLowerCase();
  if (n.includes("water") || n.includes("humectant") || n.includes("surfactant")) return "Water";
  if (n.includes("lipid") || n.includes("oil") || n.includes("superfat")) return "Oil";
  if (n.includes("preservative") || n.includes("antioxidant") || n.includes("chelating") || n.includes("stabilising")) return "Shield";
  if (n.includes("essential") || n.includes("fragrance") || n.includes("flavour") || n.includes("extract")) return "Flower";
  if (n.includes("clay") || n.includes("charcoal") || n.includes("abrasive") || n.includes("zinc") || n.includes("mica")) return "Leaf";
  return "Flask";
}

function inferSolubility(sectionName: string, description = ""): Solubility {
  const s = `${sectionName} ${description}`.toLowerCase();
  if (
    s.includes("lipid") ||
    s.includes("oil soluble") ||
    s.includes("oil-soluble") ||
    s.includes("oils & butters") ||
    s.includes("essential oil") ||
    s.includes("butter") ||
    s.includes("oil compatible")
  ) {
    return "Oil Soluble";
  }
  if (
    s.includes("clay") ||
    s.includes("charcoal") ||
    s.includes("mica") ||
    s.includes("zinc oxide") ||
    s.includes("abrasive") ||
    s.includes("gum") ||
    s.includes("polymer") ||
    s.includes("emulsifier") ||
    s.includes("consistency factor")
  ) {
    return "Dispersible";
  }
  return "Water Soluble";
}

function inferOriginSource(description = ""): OriginSource {
  const d = description.trim().toLowerCase();
  if (d.startsWith("synthetic")) return "Bio-tech Synthetic";
  if (d.startsWith("natural")) return "Natural Origin";
  if (d.includes("naturally derived") || d.includes("plant") || d.includes("botanical")) {
    return "Natural Origin";
  }
  return "Identical-Synthetic";
}

function inferCategoryAndType(templateName: string): {
  category: string;
  formulaType: string;
} {
  const lower = templateName.toLowerCase();
  const isHair =
    lower.includes("shampoo") ||
    lower.includes("conditioner") ||
    lower.includes("hair");
  const category = isHair ? "Hair Care" : "Skin Care";

  let formulaType = "Formulation";
  if (lower.includes("shampoo")) formulaType = "Shampoo";
  else if (lower.includes("conditioner")) formulaType = "Conditioner";
  else if (lower.includes("balm")) formulaType = "Balm";
  else if (lower.includes("scrub")) formulaType = "Scrub";
  else if (lower.includes("mask")) formulaType = "Mask";
  else if (lower.includes("cleanser") || lower.includes("wash") || lower.includes("micellar"))
    formulaType = "Cleanser";
  else if (lower.includes("serum")) formulaType = "Serum";
  else if (lower.includes("cream") || lower.includes("butter") || lower.includes("creme"))
    formulaType = "Cream";
  else if (lower.includes("lotion")) formulaType = "Lotion";
  else if (lower.includes("gel") || lower.includes("oleogel")) formulaType = "Gel";
  else if (lower.includes("spray") || lower.includes("mist")) formulaType = "Mist / Spray";
  else if (lower.includes("toner")) formulaType = "Toner";
  else if (lower.includes("ointment")) formulaType = "Ointment";
  else if (lower.includes("oil")) formulaType = "Oil";

  return { category, formulaType };
}

function buildMethodSteps(templateName: string, sections: RawSection[]): string[] {
  const lower = templateName.toLowerCase();
  const hasWater = sections.some(
    (s) => s.selectionType === "constant" && s.name.toLowerCase().includes("water")
  );
  const phaseLetters = [...new Set(sections.map((s) => s.phase))].sort();

  if (!hasWater) {
    return [
      `Weigh all Phase A lipid base and oil/butter ingredients accurately into a heat-safe stainless steel or glass beaker.`,
      `Heat gently to 65–75°C with slow, uniform stirring until all solid waxes, butters, and consistency factors are completely melted.`,
      `Cool the mixture below 40°C while stirring gently to prevent graininess, then incorporate any heat-sensitive antioxidants, actives, or essential oils (${phaseLetters.filter((p) => p !== "A").map((p) => `Phase ${p}`).join(", ") || "cool-down phase"}).`,
      `Verify homogeneity and viscosity, then pour into sanitized containers and allow to set undisturbed.`,
    ];
  }

  if (lower.includes("w/o")) {
    return [
      `Prepare the continuous oil/emulsifier phase and the internal water phase in separate vessels, heating to 70–75°C if solid waxes or emulsifiers are present.`,
      `Slowly add the aqueous phase to the oil phase in small increments under continuous high-shear homogenization to form a stable W/O emulsion.`,
      `Cool under steady moderate mixing until temperature drops below 40°C.`,
      `Add cool-down actives, preservatives, antioxidants, and fragrance; mix until uniform and verify final stability and appearance.`,
    ];
  }

  if (
    lower.includes("shampoo") ||
    lower.includes("wash") ||
    lower.includes("foaming") ||
    lower.includes("cleanser")
  ) {
    return [
      `Combine Phase A (Water, water alternatives, chelating agents, and any humectants/polymers) in the main mixing vessel and mix until fully hydrated and uniform.`,
      `Slowly incorporate Phase B surfactants under gentle, low-shear agitation to minimize aeration and foaming.`,
      `Add any conditioning, superfatting, or thickening phases sequentially while maintaining smooth stirring.`,
      `Incorporate preservatives, fragrance/essential oils, and actives at room temperature (<40°C), adjust final pH to the target range (typically 5.0–5.5), and allow air bubbles to clear before filling.`,
    ];
  }

  if (
    lower.includes("o/w") ||
    lower.includes("cream") ||
    lower.includes("lotion") ||
    lower.includes("butter") ||
    lower.includes("conditioner")
  ) {
    return [
      `Combine the aqueous phase ingredients (Phase A) in the main beaker and heat to 70–75°C with steady stirring until uniform.`,
      `Combine the oil and emulsifier phase ingredients in a separate vessel and heat to 70–75°C until completely melted and homogeneous.`,
      `Slowly add the oil phase into the water phase under high-shear homogenization for 3–5 minutes until a smooth, glossy emulsion forms.`,
      `Cool with gentle propeller mixing below 40°C, then add cool-down actives, preservatives, antioxidants, and fragrance. Check and adjust final pH before packaging.`,
    ];
  }

  return [
    `Combine Phase A (Water and water-soluble base ingredients) in the main vessel and mix until completely clear and uniform.`,
    `If using gums or polymers, sprinkle slowly under vortex mixing and allow complete hydration without lumps.`,
    `Pre-solubilize any oil-soluble actives, fragrances, or essential oils with the solubiliser phase (if applicable) before adding to the batch.`,
    `Add remaining actives and preservatives below 40°C, verify target pH and viscosity, and package into sanitized containers.`,
  ];
}

function extractMethodSteps(tpl: RawTemplate): string[] {
  const rawSteps = tpl.completeFormula?.methodSteps;
  if (Array.isArray(rawSteps) && rawSteps.length > 0) {
    const cleaned = rawSteps
      .map((s) => String(s || "").replace(/^\s*\d+\.\s*/, "").trim())
      .filter(Boolean);
    if (cleaned.length > 0) return cleaned;
  }

  const rawText = tpl.completeFormula?.methodText || tpl.methodText;
  if (typeof rawText === "string" && rawText.trim()) {
    const cleaned = rawText
      .split(/\r?\n+/)
      .map((s) => s.replace(/^\s*\d+\.\s*/, "").trim())
      .filter(Boolean);
    if (cleaned.length > 0) return cleaned;
  }

  return buildMethodSteps(tpl.formula.name, tpl.sections);
}

function buildCompleteRangeMap(
  tpl: RawTemplate
): Map<string, Map<string, AllowedPercentageRange>> {
  const bySection = new Map<string, Map<string, AllowedPercentageRange>>();
  for (const cfSec of tpl.completeFormula?.sections || []) {
    const ingMap = new Map<string, AllowedPercentageRange>();
    for (const entry of cfSec.selectedEntries || []) {
      if (
        entry.allowedPercentageRange &&
        typeof entry.allowedPercentageRange.min === "number" &&
        typeof entry.allowedPercentageRange.max === "number"
      ) {
        ingMap.set(String(entry.id), entry.allowedPercentageRange);
      }
    }
    bySection.set(String(cfSec.id), ingMap);
  }
  return bySection;
}

function clampPct(val: number): number {
  return Math.max(0, Math.min(100, val));
}

async function run() {
  const uri = process.env.MONGO_URI || process.env.DB_URI;
  if (!uri) {
    throw new Error("Missing MONGO_URI (or DB_URI) in .env");
  }

  const dataPath = path.resolve(__dirname, "../data/skin-hair-care-templates.json");
  if (!fs.existsSync(dataPath)) {
    throw new Error(`Dataset JSON not found at ${dataPath}`);
  }

  const raw: RawDataset = JSON.parse(fs.readFileSync(dataPath, "utf8"));
  console.log(`📦 Loaded ${raw.templates.length} templates from ${path.basename(dataPath)}`);

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 30000 });
  console.log("✅ Connected to MongoDB");

  const adminUser =
    (await userModel.findOne({ role: "admin" })) || (await userModel.findOne());
  const createdBy = adminUser ? adminUser._id : new mongoose.Types.ObjectId();

  // ── 1. Create / Upsert the new Subscription Package (preserving custom admin price/currency)
  const pkg = await subscriptionPackageModel.findOneAndUpdate(
    { name: "Skin & Hair Care Pro" },
    {
      $set: {
        description:
          "Complete cosmetic formulation suite featuring 40 professional Skin & Hair Care templates, 557 cosmetic ingredients, and automatic Q.S. 100% water & lipid base balancing.",
        features: [
          "40 Professional Skin & Hair Care Templates",
          "557 Cosmetic Ingredients Library",
          "Automatic Q.S. 100% Water & Lipid Base Balancing",
          "Batch Weight & PDF Formulation Sheets",
          "Phase & Concentration Validation Rules",
        ],
        activeStatus: true,
      },
      $setOnInsert: {
        name: "Skin & Hair Care Pro",
        price: 99,
        allowMonthly: true,
        allowYearly: true,
        annualDiscountPercent: 20,
        currency: "USD",
        durationDays: 365,
        createdBy,
      },
    },
    { upsert: true, returnDocument: "after", runValidators: true, setDefaultsOnInsert: true }
  );
  console.log(`✅ Package ready: "${pkg.name}" (${pkg._id})`);

  // ── 2. Collect unique sections (categories), phases, and ingredients ────────
  const uniqueSectionNames = new Set<string>();
  const phaseToCategories = new Map<string, Set<string>>();
  const uniqueIngredients = new Map<
    string,
    { ing: RawIngredient; primarySection: string }
  >();

  for (const tpl of raw.templates) {
    for (const sec of tpl.sections) {
      uniqueSectionNames.add(sec.name);
      if (!phaseToCategories.has(sec.phase)) {
        phaseToCategories.set(sec.phase, new Set());
      }
      phaseToCategories.get(sec.phase)!.add(sec.name);

      for (const ing of sec.ingredients || []) {
        if (!uniqueIngredients.has(ing.id)) {
          uniqueIngredients.set(ing.id, { ing, primarySection: sec.name });
        }
      }
    }
  }

  // ── 3. Upsert all Ingredient Categories ─────────────────────────────────────
  const categoryIdByName = new Map<string, mongoose.Types.ObjectId>();
  const sortedSections = [...uniqueSectionNames].sort();

  for (let idx = 0; idx < sortedSections.length; idx++) {
    const secName = sortedSections[idx]!;
    const code = slugToCode("CAT", secName);
    const catDoc = await ingredientCategoryModel.findOneAndUpdate(
      { code },
      {
        name: secName,
        code,
        description: `Cosmetic ingredient category for ${secName}.`,
        displayOrder: idx + 1,
        iconEnum: inferCategoryIcon(secName),
        isMinAllowed: true,
        isMaxAllowed: true,
        isRequiredFormula: secName.toLowerCase() === "water" || secName.toLowerCase().includes("lipid base"),
        isAutoValidationEnabled: true,
        activeStatus: true,
        createdBy,
      },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
    );
    categoryIdByName.set(secName, catDoc._id);
  }
  console.log(`✅ Seeded ${categoryIdByName.size} Ingredient Categories`);

  // ── 4. Upsert Phases A–F ────────────────────────────────────────────────────
  const phaseIdByLetter = new Map<string, mongoose.Types.ObjectId>();
  const phaseDescriptions: Record<string, string> = {
    A: "Primary base phase (Water / Lipid Base & initial dispersibles)",
    B: "Secondary formulation phase (Surfactants, Oil Phase, or Humectants)",
    C: "Emulsification, conditioning, or intermediate processing phase",
    D: "Cool-down phase (Actives, Extracts, Clays, or Thickeners)",
    E: "Finishing & preservation phase",
    F: "Final preservation & pH adjustment phase",
  };

  for (const letter of [...phaseToCategories.keys()].sort()) {
    const catIds = [...(phaseToCategories.get(letter) || [])]
      .map((name) => categoryIdByName.get(name))
      .filter((id): id is mongoose.Types.ObjectId => Boolean(id));

    const phaseDoc = await phaseModel.findOneAndUpdate(
      { code: `PHASE_${letter}` },
      {
        $setOnInsert: {
          name: `Phase ${letter}`,
          code: `PHASE_${letter}`,
          description: phaseDescriptions[letter] || `Formulation Phase ${letter}`,
          createdBy,
        },
        $addToSet: {
          assignedCategories: { $each: catIds },
        },
      },
      { upsert: true, returnDocument: "after", runValidators: true, setDefaultsOnInsert: true }
    );
    phaseIdByLetter.set(letter, phaseDoc._id);
  }
  console.log(`✅ Seeded ${phaseIdByLetter.size} Phases (${[...phaseIdByLetter.keys()].join(", ")})`);

  // ── 5. Upsert all 557 Ingredients (bulkWrite for speed) ─────────────────────
  const ingBulkOps = [];
  for (const [extId, { ing, primarySection }] of uniqueIngredients.entries()) {
    const internalCode = `CCF-${String(extId).padStart(5, "0")}`;
    const catId = categoryIdByName.get(primarySection)!;
    const isWater = ing.name.trim().toLowerCase() === "water";
    const isBase =
      isWater || primarySection.toLowerCase().includes("lipid base");

    ingBulkOps.push({
      updateOne: {
        filter: { internalCode },
        update: {
          $set: {
            commercialName: ing.name.trim(),
            inciName: isWater ? "Aqua" : ing.name.trim(),
            categoryId: catId,
            internalCode,
            primaryFunction: primarySection,
            technicalDescription: (ing.description || "").trim(),
            keyBenefits: [],
            usageGuidelines: {
              minPercentage: 0,
              maxPercentage: 100,
              defaultPercentage: isBase ? 0 : 1,
              pHMin: 0,
              pHMax: 14,
              tempStabilityValue: 75,
              solubility: inferSolubility(primarySection, ing.description),
            },
            originSource: inferOriginSource(ing.description),
            compatibilityScore: 100,
            certifications: [],
            createdBy,
          },
        },
        upsert: true,
      },
    });
  }

  await ingredientModel.bulkWrite(ingBulkOps);

  const allSeededIngs = await ingredientModel
    .find({ internalCode: { $regex: /^CCF-/ } })
    .select("_id internalCode")
    .lean();
  const ingIdByExtId = new Map<string, mongoose.Types.ObjectId>();
  for (const doc of allSeededIngs) {
    const num = String(parseInt(doc.internalCode.replace("CCF-", ""), 10));
    ingIdByExtId.set(num, doc._id as mongoose.Types.ObjectId);
  }
  console.log(`✅ Seeded ${ingIdByExtId.size} Ingredients`);

  // ── 6. Upsert all 40 Formula Templates ──────────────────────────────────────
  let seededTemplates = 0;
  for (const tpl of raw.templates) {
    const { category, formulaType } = inferCategoryAndType(tpl.formula.name);
    const completeRangesBySec = buildCompleteRangeMap(tpl);

    const mappedPhases = tpl.sections.map((sec) => {
      const isConstantBase = sec.selectionType === "constant";
      const catId = categoryIdByName.get(sec.name);
      const phaseObjId = phaseIdByLetter.get(sec.phase);
      const secRangeMap = completeRangesBySec.get(String(sec.id));

      const seenInSec = new Set<string>();
      const ingredients = (sec.ingredients || [])
        .map((ing) => {
          const objId = ingIdByExtId.get(String(ing.id));
          if (!objId) return null;
          const idStr = objId.toString();
          if (seenInSec.has(idStr)) return null;
          seenInSec.add(idStr);

          const range =
            ing.allowedPercentageRange || secRangeMap?.get(String(ing.id)) || null;
          const minPct = isConstantBase
            ? 0
            : range
            ? clampPct(range.min)
            : 0;
          const maxPct = isConstantBase
            ? clampPct(sec.maxPercentage ?? 100)
            : range
            ? Math.max(minPct, clampPct(range.max))
            : clampPct(sec.maxPercentage ?? 100);

          return {
            ingredientId: objId,
            minPercentage: minPct,
            maxPercentage: maxPct,
            isRequired: isConstantBase,
            isQsBase: isConstantBase,
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      const maxItems = Math.max(sec.maxIngredients || 1, 1);
      const minItems = Math.min(sec.minIngredients ?? 0, maxItems);

      return {
        phaseId: phaseObjId,
        phaseName: `Phase ${sec.phase} — ${sec.name}`,
        minPercentage: sec.minPercentage ?? 0,
        maxPercentage: sec.maxPercentage ?? 100,
        minItems,
        maxItems,
        allowedCategories: catId
          ? [
              {
                categoryId: catId,
                minItems,
                maxItems,
                minPercentage: sec.minPercentage ?? 0,
                maxPercentage: sec.maxPercentage ?? 100,
                minPercentagePerItem: 0,
                maxPercentagePerItem: sec.maxPercentage ?? 100,
              },
            ]
          : [],
        ingredients,
      };
    });

    await formulaTemplateModel.findOneAndUpdate(
      { templateName: tpl.formula.name, packageId: pkg._id },
      {
        $set: {
          templateName: tpl.formula.name,
          category,
          formulaType,
          packageId: pkg._id,
          description: `Professional ${tpl.formula.name} formulation template with ${tpl.sections.length} structured phases and automatic Q.S. 100% base balancing.`,
          phases: mappedPhases,
          compatibilityRules: [],
          methodSteps: extractMethodSteps(tpl),
          activeStatus: true,
          createdBy,
        },
        $setOnInsert: {
          isFreeTrial: false,
        },
      },
      { upsert: true, returnDocument: "after", runValidators: true, setDefaultsOnInsert: true }
    );
    seededTemplates++;
  }

  console.log(
    `✅ Seeded ${seededTemplates} Formula Templates linked to package "${pkg.name}" (${pkg._id})`
  );

  await mongoose.disconnect();
  process.exit(0);
}

run().catch((err) => {
  console.error("❌ Skin & Hair Care seed failed:", err);
  process.exit(1);
});
