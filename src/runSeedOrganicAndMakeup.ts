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
  if (n.includes("lipid") || n.includes("oil") || n.includes("superfat") || n.includes("wax") || n.includes("lip "))
    return "Oil";
  if (n.includes("preservative") || n.includes("antioxidant") || n.includes("chelating") || n.includes("stabilising"))
    return "Shield";
  if (n.includes("essential") || n.includes("fragrance") || n.includes("flavour") || n.includes("extract"))
    return "Flower";
  if (
    n.includes("clay") ||
    n.includes("charcoal") ||
    n.includes("abrasive") ||
    n.includes("zinc") ||
    n.includes("mica") ||
    n.includes("powder") ||
    n.includes("pigment") ||
    n.includes("colour") ||
    n.includes("color")
  )
    return "Leaf";
  return "Flask";
}

function inferSolubility(sectionName: string, description = ""): Solubility {
  const s = `${sectionName} ${description}`.toLowerCase();
  if (
    s.includes("lipid") ||
    s.includes("oil soluble") ||
    s.includes("oil-soluble") ||
    s.includes("oils & butters") ||
    s.includes("oil solvent") ||
    s.includes("essential oil") ||
    s.includes("butter") ||
    s.includes("wax") ||
    s.includes("lip gloss") ||
    s.includes("stick base") ||
    s.includes("oil compatible")
  ) {
    return "Oil Soluble";
  }
  if (
    s.includes("clay") ||
    s.includes("charcoal") ||
    s.includes("mica") ||
    s.includes("powder") ||
    s.includes("pigment") ||
    s.includes("colour") ||
    s.includes("color") ||
    s.includes("oxide") ||
    s.includes("titanium") ||
    s.includes("zinc") ||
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

function inferOriginSource(description = "", isOrganicDataset = false): OriginSource {
  const d = description.trim().toLowerCase();
  if (d.startsWith("synthetic")) return "Bio-tech Synthetic";
  if (d.startsWith("natural") || d.startsWith("organic") || isOrganicDataset) return "Natural Origin";
  if (d.includes("naturally derived") || d.includes("plant") || d.includes("botanical")) {
    return "Natural Origin";
  }
  return "Identical-Synthetic";
}

function inferFormulaType(templateName: string, datasetLabel: string): string {
  const lower = templateName.toLowerCase();
  if (lower.includes("shampoo")) return "Shampoo";
  if (lower.includes("conditioner")) return "Conditioner";
  if (lower.includes("lipstick") || lower.includes("lip gloss") || lower.includes("lip tint"))
    return "Lip Makeup";
  if (lower.includes("mascara") || lower.includes("eyeliner") || lower.includes("eyeshadow") || lower.includes("brow"))
    return "Eye Makeup";
  if (lower.includes("foundation") || lower.includes("concealer") || lower.includes("bb ") || lower.includes("cc "))
    return "Foundation";
  if (lower.includes("blush") || lower.includes("bronzer") || lower.includes("highlighter") || lower.includes("powder"))
    return "Powder Makeup";
  if (lower.includes("primer")) return "Primer";
  if (lower.includes("balm")) return "Balm";
  if (lower.includes("scrub")) return "Scrub";
  if (lower.includes("mask")) return "Mask";
  if (lower.includes("cleanser") || lower.includes("wash") || lower.includes("micellar"))
    return "Cleanser";
  if (lower.includes("serum")) return "Serum";
  if (lower.includes("cream") || lower.includes("butter") || lower.includes("creme"))
    return "Cream";
  if (lower.includes("lotion")) return "Lotion";
  if (lower.includes("gel") || lower.includes("oleogel")) return "Gel";
  if (lower.includes("spray") || lower.includes("mist")) return "Mist / Spray";
  if (lower.includes("toner")) return "Toner";
  if (lower.includes("ointment")) return "Ointment";
  if (lower.includes("oil")) return "Oil";
  return datasetLabel === "Makeup" ? "Color Cosmetics" : "Organic Formulation";
}

function buildMethodSteps(templateName: string, sections: RawSection[], datasetLabel: string): string[] {
  const lower = templateName.toLowerCase();
  const hasWater = sections.some(
    (s) => s.selectionType === "constant" && s.name.toLowerCase().includes("water")
  );
  const hasPowderBase = sections.some(
    (s) => s.selectionType === "constant" && s.name.toLowerCase().includes("powder")
  );
  const phaseLetters = [...new Set(sections.map((s) => s.phase))].sort();

  if (hasPowderBase) {
    return [
      `Weigh the Phase A Powder Base (Mica) and all dry pigments, fillers, and minerals accurately into a clean grinding/blending vessel.`,
      `Grind or micronize dry powders thoroughly until uniform color dispersion is achieved with zero streaks or agglomerates.`,
      `Slowly add any liquid binder oils, silicones, or esters dropwise while blending to coat the powders evenly.`,
      `Verify shade consistency and skin payoff, then fill into sifter jars (loose powder) or press evenly into pans using a cosmetic press.`,
    ];
  }

  if (!hasWater) {
    return [
      `Weigh Phase A lipid/stick/oil base ingredients together with any pigments or waxes into a heat-safe stainless steel or glass beaker.`,
      `Heat gently to 70–80°C with steady stirring until all waxes, butters, and consistency factors are completely melted and pigments are uniformly dispersed.`,
      `Cool slightly while stirring to maintain uniform suspension, then add heat-sensitive antioxidants, actives, or fragrance/flavour (${phaseLetters.filter((p) => p !== "A").map((p) => `Phase ${p}`).join(", ") || "cool-down phase"}).`,
      `Pour into sanitized molds, tubes, or containers at the appropriate pouring temperature and allow to cool undisturbed.`,
    ];
  }

  if (lower.includes("w/o")) {
    return [
      `Prepare the continuous oil/emulsifier phase (and dispersed pigments if applicable) and the internal water phase in separate vessels, heating to 70–75°C if waxes are present.`,
      `Slowly add the aqueous phase into the oil phase in small increments under continuous high-shear homogenization until a stable W/O emulsion forms.`,
      `Cool under steady moderate mixing until temperature drops below 40°C.`,
      `Add cool-down actives, preservatives, antioxidants, and fragrance; mix until uniform and verify stability.`,
    ];
  }

  if (
    lower.includes("shampoo") ||
    lower.includes("wash") ||
    lower.includes("foaming") ||
    lower.includes("cleanser")
  ) {
    return [
      `Combine Phase A (Water, hydrosols/water alternatives, chelating agents, and any humectants/gums) and mix until fully hydrated and uniform.`,
      `Slowly incorporate Phase B surfactants under gentle, low-shear agitation to minimize aeration and foaming.`,
      `Add conditioning, superfatting, or thickening phases sequentially while maintaining smooth stirring.`,
      `Incorporate preservatives, organic extracts, and essential oils below 40°C, adjust final pH to the target range (5.0–5.5), and allow air bubbles to settle before filling.`,
    ];
  }

  if (
    datasetLabel === "Makeup" ||
    lower.includes("o/w") ||
    lower.includes("cream") ||
    lower.includes("lotion") ||
    lower.includes("butter") ||
    lower.includes("conditioner") ||
    lower.includes("foundation")
  ) {
    return [
      `Combine the aqueous phase (Phase A) in the main beaker and heat to 70–75°C with steady stirring until uniform.`,
      `Combine the oil, emulsifier, and any oil-dispersed pigments/waxes in a separate vessel and heat to 70–75°C until completely melted and homogeneous.`,
      `Slowly add the oil phase into the water phase under high-shear homogenization for 3–5 minutes until a smooth, glossy emulsion forms.`,
      `Cool with gentle propeller mixing below 40°C, then add cool-down actives, preservatives, antioxidants, and fragrance. Verify final pH and shade uniformity before packaging.`,
    ];
  }

  return [
    `Combine Phase A (Water and water-soluble base ingredients) in the main vessel and mix until clear and uniform.`,
    `Sprinkle gums or polymers slowly under vortex mixing and allow complete hydration without lumps.`,
    `Pre-solubilize any oil-soluble actives or essential oils with the solubiliser phase (if applicable) before incorporating into the batch.`,
    `Add remaining actives and preservatives below 40°C, verify target pH and viscosity, and package into sanitized containers.`,
  ];
}

/**
 * Returns the effective ingredient list for a section.
 * For the 22 Organic templates where the constant Water section has `ingredients: []`
 * and `entries: [{ id: "908", name: "Water" }]`, falls back to `entries`.
 */
function getSectionIngredients(sec: RawSection): RawIngredient[] {
  if (sec.ingredients && sec.ingredients.length > 0) {
    return sec.ingredients;
  }
  if (sec.entries && sec.entries.length > 0) {
    return sec.entries.map((e) => ({
      id: e.id,
      name: e.name,
      description:
        e.name.toLowerCase() === "water"
          ? "Natural. Source de-ionised (demineralised) sterile cosmetic-grade water."
          : `Base ingredient (${e.name}).`,
    }));
  }
  if (sec.selectionType === "constant" && sec.name.toLowerCase().includes("water")) {
    return [
      {
        id: "908",
        name: "Water",
        description:
          "Natural. Source de-ionised (demineralised) sterile cosmetic-grade water.",
      },
    ];
  }
  return [];
}

interface DatasetConfig {
  fileName: string;
  packageName: string;
  packageDescription: string;
  packagePrice: number;
  packageFeatures: string[];
  categoryLabel: string;
  collisionSuffix: string;
  isOrganic: boolean;
}

const DATASETS: DatasetConfig[] = [
  {
    fileName: "organic-templates.json",
    packageName: "Organic Cosmetics Pro",
    packageDescription:
      "Certified-style organic cosmetic formulation suite featuring 33 Organic Skin & Hair Care templates, botanical ingredients, and automatic Q.S. 100% water & lipid base balancing.",
    packagePrice: 129,
    packageFeatures: [
      "33 Organic Skin & Hair Care Templates",
      "288+ Natural & Organic Ingredients",
      "Automatic Q.S. 100% Water & Lipid Base Balancing",
      "Batch Weight & PDF Formulation Sheets",
      "Phase & Concentration Validation Rules",
    ],
    categoryLabel: "Organic",
    collisionSuffix: " (Organic)",
    isOrganic: true,
  },
  {
    fileName: "makeup-templates.json",
    packageName: "Makeup Formulator Pro",
    packageDescription:
      "Professional color cosmetics formulation suite featuring 23 Makeup templates (foundations, lipsticks, glosses, powders, blushes, mascaras) with automatic Q.S. 100% base balancing.",
    packagePrice: 149,
    packageFeatures: [
      "23 Professional Makeup & Color Cosmetic Templates",
      "272+ Pigments, Micas, Waxes & Makeup Bases",
      "Automatic Q.S. 100% Powder, Lipid & Water Base Balancing",
      "Batch Weight & PDF Formulation Sheets",
      "Phase & Concentration Validation Rules",
    ],
    categoryLabel: "Makeup",
    collisionSuffix: " (Makeup)",
    isOrganic: false,
  },
];

function extractMethodSteps(tpl: RawTemplate, datasetLabel: string): string[] {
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

  return buildMethodSteps(tpl.formula.name, tpl.sections, datasetLabel);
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

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 30000 });
  console.log("✅ Connected to MongoDB");

  const adminUser =
    (await userModel.findOne({ role: "admin" })) || (await userModel.findOne());
  const createdBy = adminUser ? adminUser._id : new mongoose.Types.ObjectId();

  // Pre-load existing template names from other packages to avoid overwriting Skin & Hair Care
  const existingTemplates = await formulaTemplateModel
    .find({})
    .select("templateName packageId")
    .lean();

  const phaseDescriptions: Record<string, string> = {
    A: "Primary base phase (Water / Lipid Base / Powder Base & initial dispersibles)",
    B: "Secondary formulation phase (Surfactants, Oil Phase, Pigments, or Humectants)",
    C: "Emulsification, conditioning, or intermediate processing phase",
    D: "Cool-down phase (Actives, Extracts, Clays, or Thickeners)",
    E: "Finishing & preservation phase",
    F: "Final preservation & pH adjustment phase",
  };

  for (const cfg of DATASETS) {
    const dataPath = path.resolve(__dirname, "../data", cfg.fileName);
    if (!fs.existsSync(dataPath)) {
      throw new Error(`Dataset JSON not found at ${dataPath}`);
    }

    const raw: RawDataset = JSON.parse(fs.readFileSync(dataPath, "utf8"));
    console.log(`\n📦 Processing ${cfg.packageName}: ${raw.templates.length} templates from ${cfg.fileName}`);

    // 1. Upsert Subscription Package (preserving custom admin price/currency/billing options)
    const pkg = await subscriptionPackageModel.findOneAndUpdate(
      { name: cfg.packageName },
      {
        $set: {
          description: cfg.packageDescription,
          features: cfg.packageFeatures,
          activeStatus: true,
        },
        $setOnInsert: {
          name: cfg.packageName,
          price: cfg.packagePrice,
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

    // Track names belonging to OTHER packages so we never overwrite them
    const otherPackageTemplateNames = new Set(
      existingTemplates
        .filter((et) => String(et.packageId) !== String(pkg._id))
        .map((et) => et.templateName)
    );

    // 2. Collect unique categories, phases, and ingredients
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

        for (const ing of getSectionIngredients(sec)) {
          if (!uniqueIngredients.has(String(ing.id))) {
            uniqueIngredients.set(String(ing.id), { ing, primarySection: sec.name });
          }
        }
      }
    }

    // 3. Upsert Ingredient Categories
    const categoryIdByName = new Map<string, mongoose.Types.ObjectId>();
    const sortedSections = [...uniqueSectionNames].sort();

    for (let idx = 0; idx < sortedSections.length; idx++) {
      const secName = sortedSections[idx]!;
      const code = slugToCode("CAT", secName);
      const catDoc = await ingredientCategoryModel.findOneAndUpdate(
        { code },
        {
          $setOnInsert: {
            name: secName,
            code,
            description: `Cosmetic ingredient category for ${secName}.`,
            displayOrder: 50 + idx,
            iconEnum: inferCategoryIcon(secName),
            isMinAllowed: true,
            isMaxAllowed: true,
            isRequiredFormula:
              secName.toLowerCase() === "water" ||
              secName.toLowerCase().includes("base"),
            isAutoValidationEnabled: true,
            activeStatus: true,
            createdBy,
          },
        },
        { upsert: true, returnDocument: "after", runValidators: true, setDefaultsOnInsert: true }
      );
      categoryIdByName.set(secName, catDoc._id);
    }
    console.log(`✅ Categories synced: ${categoryIdByName.size}`);

    // 4. Upsert Phases A–F (preserving existing assignedCategories via $addToSet)
    const phaseIdByLetter = new Map<string, mongoose.Types.ObjectId>();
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
    console.log(`✅ Phases synced: ${[...phaseIdByLetter.keys()].join(", ")}`);

    // 5. Upsert Ingredients via bulkWrite
    const ingBulkOps = [];
    for (const [extId, { ing, primarySection }] of uniqueIngredients.entries()) {
      const internalCode = `CCF-${String(extId).padStart(5, "0")}`;
      const catId = categoryIdByName.get(primarySection)!;
      const isWater = ing.name.trim().toLowerCase() === "water";
      const isBase =
        isWater ||
        primarySection.toLowerCase().includes("base") ||
        primarySection.toLowerCase().includes("oil solvent");

      ingBulkOps.push({
        updateOne: {
          filter: { internalCode },
          update: {
            $setOnInsert: {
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
              originSource: inferOriginSource(ing.description, cfg.isOrganic),
              compatibilityScore: 100,
              certifications: (cfg.isOrganic ? ["COSMOS Standard"] : []) as Certification[],
              createdBy,
            },
          },
          upsert: true,
        },
      });
    }

    if (ingBulkOps.length > 0) {
      await ingredientModel.bulkWrite(ingBulkOps);
    }

    const neededCodes = [...uniqueIngredients.keys()].map(
      (id) => `CCF-${String(id).padStart(5, "0")}`
    );
    const fetchedIngs = await ingredientModel
      .find({ internalCode: { $in: neededCodes } })
      .select("_id internalCode")
      .lean();
    const ingIdByExtId = new Map<string, mongoose.Types.ObjectId>();
    for (const doc of fetchedIngs) {
      const num = String(parseInt(doc.internalCode.replace("CCF-", ""), 10));
      ingIdByExtId.set(num, doc._id as mongoose.Types.ObjectId);
    }
    console.log(`✅ Ingredients synced: ${ingIdByExtId.size}`);

    // 6. Upsert Formula Templates
    let seededCount = 0;
    for (const tpl of raw.templates) {
      const rawName = tpl.formula.name.trim();
      const templateName = otherPackageTemplateNames.has(rawName)
        ? `${rawName}${cfg.collisionSuffix}`
        : rawName;

      const formulaType = inferFormulaType(rawName, cfg.categoryLabel);
      const completeRangesBySec = buildCompleteRangeMap(tpl);

      const mappedPhases = tpl.sections.map((sec) => {
        const isConstantBase = sec.selectionType === "constant";
        const catId = categoryIdByName.get(sec.name);
        const phaseObjId = phaseIdByLetter.get(sec.phase);
        const secRangeMap = completeRangesBySec.get(String(sec.id));

        const seenInSec = new Set<string>();
        const ingredients = getSectionIngredients(sec)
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
        { templateName, packageId: pkg._id },
        {
          $set: {
            templateName,
            category: cfg.categoryLabel,
            formulaType,
            packageId: pkg._id,
            description: `Professional ${templateName} formulation template with ${tpl.sections.length} structured phases and automatic Q.S. 100% base balancing.`,
            phases: mappedPhases,
            compatibilityRules: [],
            methodSteps: extractMethodSteps(tpl, cfg.categoryLabel),
            activeStatus: true,
            createdBy,
          },
          $setOnInsert: {
            isFreeTrial: false,
          },
        },
        { upsert: true, returnDocument: "after", runValidators: true, setDefaultsOnInsert: true }
      );
      seededCount++;
    }

    console.log(
      `✅ Seeded ${seededCount} Formula Templates linked to "${pkg.name}" (${pkg._id})`
    );
  }

  console.log("\n🎉 All Organic & Makeup datasets seeded successfully!");
  await mongoose.disconnect();
  process.exit(0);
}

run().catch((err) => {
  console.error("❌ Organic & Makeup seed failed:", err);
  process.exit(1);
});
