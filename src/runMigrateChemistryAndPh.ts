import dotenv from "dotenv";
import mongoose from "mongoose";
import { ingredientCategoryModel } from "./modules/DB/models/ingredientCategory.model.js";
import {
  ingredientModel,
  type IChemistryMetadata,
} from "./modules/DB/models/ingredient.model.js";
import { formulaTemplateModel } from "./modules/DB/models/formulaTemplate.model.js";
import {
  globalRuleModel,
  type GlobalRuleScope,
} from "./modules/DB/models/globalRule.model.js";
import { userModel } from "./modules/DB/models/user.model.js";

dotenv.config();

function norm(str?: string): string {
  return String(str || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

interface GumChemistrySpec {
  matchers: string[];
  pHMin: number;
  pHMax: number;
  chemistry: IChemistryMetadata;
}

const GUM_SPECS: GumChemistrySpec[] = [
  {
    matchers: ["carbomer carbomer 980", "carbomer 980"],
    pHMin: 5.5,
    pHMax: 9.0,
    chemistry: {
      dispersionMethod: "water_neutralize",
      requiresNeutralization: true,
      electrolyteSensitive: true,
      heatSensitive: false,
      conditioningPolymer: false,
      charge: "anionic",
    },
  },
  {
    matchers: [
      "acrylate c10 30 alkyl acrylate crosspolymer pemulen ez 4u",
      "acrylates c10 30 alkyl acrylate crosspolymer pemulen tr 2",
    ],
    pHMin: 5.5,
    pHMax: 9.0,
    chemistry: {
      dispersionMethod: "water_neutralize",
      requiresNeutralization: true,
      electrolyteSensitive: true,
      heatSensitive: false,
      conditioningPolymer: false,
      charge: "anionic",
    },
  },
  {
    matchers: ["polyacrylate crosspolymer 6 sepimax zen"],
    pHMin: 2.0,
    pHMax: 8.0,
    chemistry: {
      dispersionMethod: "water_direct",
      requiresNeutralization: false,
      electrolyteSensitive: false,
      heatSensitive: false,
      conditioningPolymer: false,
    },
  },
  {
    matchers: [
      "guar hydroxypropyltrimonium chloride",
      "guar hydroxypropyl trimonium chloride",
    ],
    pHMin: 3.5,
    pHMax: 9.0,
    chemistry: {
      dispersionMethod: "water_direct",
      requiresNeutralization: false,
      electrolyteSensitive: false,
      heatSensitive: false,
      conditioningPolymer: true,
      charge: "cationic",
    },
  },
  {
    matchers: ["carrageenan gum"],
    pHMin: 4.5,
    pHMax: 9.5,
    chemistry: {
      dispersionMethod: "humectant_slurry",
      requiresNeutralization: false,
      electrolyteSensitive: false,
      heatSensitive: true,
      conditioningPolymer: false,
      charge: "anionic",
    },
  },
  // Mildly anionic natural slurry gums (trigger soft Warning only with Cationic Emulsifiers, never Error)
  {
    matchers: ["xanthan gum"],
    pHMin: 2.0,
    pHMax: 12.0,
    chemistry: {
      dispersionMethod: "humectant_slurry",
      requiresNeutralization: false,
      electrolyteSensitive: false,
      heatSensitive: false,
      conditioningPolymer: false,
      charge: "anionic",
    },
  },
  {
    matchers: [
      "acacia and xanthan gum solagum ax",
      "sclerotium gum",
      "xanthan gum lecithin sclerotium gum pullulan siligel",
    ],
    pHMin: 3.0,
    pHMax: 10.0,
    chemistry: {
      dispersionMethod: "humectant_slurry",
      requiresNeutralization: false,
      electrolyteSensitive: false,
      heatSensitive: false,
      conditioningPolymer: false,
      charge: "anionic",
    },
  },
  // Neutral / Non-ionic slurry gums
  {
    matchers: ["hydroxyethylcellulose"],
    pHMin: 2.0,
    pHMax: 12.0,
    chemistry: {
      dispersionMethod: "humectant_slurry",
      requiresNeutralization: false,
      electrolyteSensitive: false,
      heatSensitive: false,
      conditioningPolymer: false,
      charge: "non-ionic",
    },
  },
  {
    matchers: [
      "caesalpinia spinosa gum solagum tara",
      "guar gum",
      "hydroxypropyl methyl cellulose",
      "hydroxypropyl starch phosphate",
      "prebiulin c90",
    ],
    pHMin: 3.0,
    pHMax: 10.0,
    chemistry: {
      dispersionMethod: "humectant_slurry",
      requiresNeutralization: false,
      electrolyteSensitive: false,
      heatSensitive: false,
      conditioningPolymer: false,
      charge: "non-ionic",
    },
  },
];

// Core active & preservative realistic pH ranges (gradual upgrade from 0-14 defaults)
const REALISTIC_PH_SPECS: { regex: RegExp; pHMin: number; pHMax: number }[] = [
  { regex: /niacinamide|vitamin b3/i, pHMin: 5.0, pHMax: 7.5 },
  { regex: /ethyl ascorbic acid/i, pHMin: 4.0, pHMax: 6.0 },
  { regex: /ascorbyl glucoside/i, pHMin: 5.0, pHMax: 7.0 },
  { regex: /sodium ascorbyl phosphate/i, pHMin: 6.0, pHMax: 7.5 },
  { regex: /l[- ]?ascorbic acid/i, pHMin: 2.5, pHMax: 3.8 },
  { regex: /salicylic acid/i, pHMin: 3.0, pHMax: 4.8 },
  { regex: /panthenol|vitamin b5/i, pHMin: 4.0, pHMax: 7.5 },
  { regex: /\burea\b/i, pHMin: 5.0, pHMax: 7.0 },
  { regex: /gluconolactone/i, pHMin: 3.0, pHMax: 6.0 },
  { regex: /geogard ect/i, pHMin: 3.0, pHMax: 8.0 },
  { regex: /potassium sorbate|sodium benzoate|geogard 221|euxyl k712/i, pHMin: 3.0, pHMax: 5.8 },
  { regex: /phenoxyethanol/i, pHMin: 3.0, pHMax: 10.0 },
  { regex: /sodium phytate/i, pHMin: 3.5, pHMax: 9.5 },
];

const HEAT_SENSITIVE_NAME_REGEX =
  /panthenol|vitamin b5|bakuchiol|peptide|protein|hydrolysed|hydrolyzed|enzyme|papain|bromelain|retinol|retinal|ascorbic|ceramide|bisabolol|tocopherol|aloe vera/i;

interface TemplateChemUpdate {
  templateName: string;
  targetPhMin: number;
  targetPhMax: number;
  hasElectrolytes: boolean;
  excludedNames: string[];
}

const TEMPLATE_CHEM_UPDATES: TemplateChemUpdate[] = [
  {
    templateName: "Triple-Action Stable Vitamin C Glow Serum",
    targetPhMin: 4.5,
    targetPhMax: 5.2,
    hasElectrolytes: true,
    excludedNames: ["Carbomer (Carbomer 980)", "Carbomer 980"],
  },
  {
    templateName: "Pore-Refining Niacinamide & Sebum-Control Serum",
    targetPhMin: 5.2,
    targetPhMax: 5.8,
    hasElectrolytes: true,
    excludedNames: ["Carbomer (Carbomer 980)", "Carbomer 980"],
  },
  {
    templateName: "Lipid-Restore Ceramide & Panthenol Barrier Cream",
    targetPhMin: 5.0,
    targetPhMax: 5.5,
    hasElectrolytes: true,
    excludedNames: ["Carbomer (Carbomer 980)", "Carbomer 980"],
  },
  {
    templateName: "Clear-Pore Willow Bark BHA Gel Cleanser",
    targetPhMin: 4.2,
    targetPhMax: 4.8,
    hasElectrolytes: true,
    excludedNames: ["Carbomer (Carbomer 980)", "Carbomer 980"],
  },
  {
    templateName: "Botanical Bakuchiol Anti-Aging Night Emulsion",
    targetPhMin: 5.0,
    targetPhMax: 5.5,
    hasElectrolytes: true,
    excludedNames: ["Carbomer (Carbomer 980)", "Carbomer 980"],
  },
  {
    templateName: "Moisture-Lock Sulfate-Free Curly Shampoo",
    targetPhMin: 5.0,
    targetPhMax: 5.5,
    hasElectrolytes: true,
    excludedNames: ["Carbomer (Carbomer 980)", "Carbomer 980"],
  },
  {
    templateName: "Scalp-Reset Clarifying & Sebum Control Shampoo",
    targetPhMin: 4.8,
    targetPhMax: 5.5,
    hasElectrolytes: true,
    excludedNames: ["Carbomer (Carbomer 980)", "Carbomer 980"],
  },
  {
    templateName: "Intensive Bond-Smooth Deep Repair Hair Mask",
    targetPhMin: 4.0,
    targetPhMax: 4.5,
    hasElectrolytes: true,
    excludedNames: ["Carbomer (Carbomer 980)", "Carbomer 980", "Carrageenan Gum"],
  },
  {
    templateName: "Peptide & Rosemary Follicle Density Scalp Tonic",
    targetPhMin: 5.2,
    targetPhMax: 5.5,
    hasElectrolytes: true,
    excludedNames: [],
  },
  {
    templateName: "Silk-Shield Thermal Protectant Detangling Mist",
    targetPhMin: 4.2,
    targetPhMax: 4.8,
    hasElectrolytes: false,
    excludedNames: [],
  },
  {
    templateName: "Botanical Calm Organic Micellar Water",
    targetPhMin: 5.0,
    targetPhMax: 5.5,
    hasElectrolytes: true,
    excludedNames: [],
  },
  {
    templateName: "Bio-Herbal Everyday Natural Shampoo",
    targetPhMin: 5.0,
    targetPhMax: 5.5,
    hasElectrolytes: true,
    excludedNames: [],
  },
];

async function run() {
  const dryRun = process.argv.includes("--dry-run");
  const uri = process.env.MONGO_URI || process.env.DB_URI || process.env.MONGODB_URI;
  if (!uri) {
    console.error("❌ MONGO_URI (or DB_URI) is not defined in environment");
    process.exit(1);
  }

  console.log(`\n🧪 Running Complete Chemistry Metadata & Global Rules Migration`);
  console.log(`   Mode : ${dryRun ? "DRY RUN (no DB writes)" : "LIVE UPDATE"}\n`);

  await mongoose.connect(uri);
  console.log("✅ Connected to MongoDB");

  const adminUser =
    (await userModel.findOne({ role: "admin" }).select("_id").lean()) ||
    (await userModel.findOne().select("_id").lean());
  if (!adminUser) throw new Error("No admin user found for createdBy.");
  const createdBy = adminUser._id as mongoose.Types.ObjectId;

  const allCategories = await ingredientCategoryModel.find({}).lean();
  const catById = new Map(allCategories.map((c) => [String(c._id), c]));
  const findCatByCode = (code: string) =>
    allCategories.find((c) => c.code?.toUpperCase() === code.toUpperCase())?._id as
      | mongoose.Types.ObjectId
      | undefined;

  // ── 1. Populate Section 2 Chemistry Metadata across Ingredient Families ───────
  const allIngredients = await ingredientModel.find({}).lean();
  let gumCount = 0;
  let polyquatCount = 0;
  let ionicCount = 0;
  let heatSensCount = 0;
  let phRefinedCount = 0;

  for (const ing of allIngredients) {
    const cName = ing.commercialName || "";
    const nName = norm(cName);
    const cat = catById.get(String(ing.categoryId));
    const catCode = (cat?.code || "").toUpperCase();

    // Skip pH Adjusters here (handled dedicatedly in step 2)
    if (cat?.name === "pH Adjusters") continue;

    const matchedGum = GUM_SPECS.find((s) => s.matchers.includes(nName));
    if (matchedGum) {
      gumCount++;
      if (!dryRun) {
        await ingredientModel.updateOne(
          { _id: ing._id },
          {
            $set: {
              "usageGuidelines.pHMin": matchedGum.pHMin,
              "usageGuidelines.pHMax": matchedGum.pHMax,
              chemistry: matchedGum.chemistry,
            },
          }
        );
      }
      continue;
    }

    const setFields: Record<string, any> = {};

    // Polyquaterniums (Conditioning Polymers — Cationic + Exempt from Anionic Surfactant clash)
    if (catCode === "CAT_POLYQUATERNIUM_AGENT" || /polyquaternium/i.test(cName)) {
      polyquatCount++;
      setFields["chemistry.charge"] = "cationic";
      setFields["chemistry.conditioningPolymer"] = true;
      if ((ing.usageGuidelines?.pHMin ?? 0) === 0 && (ing.usageGuidelines?.pHMax ?? 14) === 14) {
        setFields["usageGuidelines.pHMin"] = 3.5;
        setFields["usageGuidelines.pHMax"] = 9.0;
      }
    } else if (catCode === "CAT_CATIONIC_EMULSIFIER") {
      ionicCount++;
      setFields["chemistry.charge"] = "cationic";
      setFields["chemistry.conditioningPolymer"] = false;
      if ((ing.usageGuidelines?.pHMin ?? 0) === 0 && (ing.usageGuidelines?.pHMax ?? 14) === 14) {
        setFields["usageGuidelines.pHMin"] = 3.5;
        setFields["usageGuidelines.pHMax"] = 7.0;
      }
    } else if (
      catCode === "CAT_ANIONIC_EMULSIFIER" ||
      catCode === "CAT_ANIONIC_PRIMARY_SURFACTANT"
    ) {
      ionicCount++;
      setFields["chemistry.charge"] = "anionic";
      if ((ing.usageGuidelines?.pHMin ?? 0) === 0 && (ing.usageGuidelines?.pHMax ?? 14) === 14) {
        setFields["usageGuidelines.pHMin"] = 4.5;
        setFields["usageGuidelines.pHMax"] = 8.5;
      }
    } else if (catCode === "CAT_AMPHOTERIC_SECONDARY_SURFACTANT") {
      ionicCount++;
      setFields["chemistry.charge"] = "amphoteric";
      if ((ing.usageGuidelines?.pHMin ?? 0) === 0 && (ing.usageGuidelines?.pHMax ?? 14) === 14) {
        setFields["usageGuidelines.pHMin"] = 4.0;
        setFields["usageGuidelines.pHMax"] = 9.5;
      }
    }

    // Heat-sensitive categories & temperature-delicate actives
    if (
      [
        "CAT_PRESERVATIVE",
        "PR",
        "CAT_ESSENTIAL_OIL_FRAGRANCE",
        "CAT_FRAGRANCE_FLAVOUR_ESSENTIAL_OIL",
        "CAT_FLAVOUR",
      ].includes(catCode) ||
      HEAT_SENSITIVE_NAME_REGEX.test(cName)
    ) {
      heatSensCount++;
      setFields["chemistry.heatSensitive"] = true;
    }

    // Realistic pH ranges for well-known actives, chelators & preservatives
    const phSpec = REALISTIC_PH_SPECS.find((s) => s.regex.test(cName));
    if (
      phSpec &&
      (ing.usageGuidelines?.pHMin ?? 0) === 0 &&
      (ing.usageGuidelines?.pHMax ?? 14) === 14
    ) {
      phRefinedCount++;
      setFields["usageGuidelines.pHMin"] = phSpec.pHMin;
      setFields["usageGuidelines.pHMax"] = phSpec.pHMax;
    }

    if (!dryRun && Object.keys(setFields).length > 0) {
      await ingredientModel.updateOne({ _id: ing._id }, { $set: setFields });
    }
  }

  console.log(
    `✅ Ingredients updated -> gums: ${gumCount} | conditioning polyquats: ${polyquatCount} | ionic surfactants/emulsifiers: ${ionicCount} | heat-sensitive: ${heatSensCount} | realistic pH ranges: ${phRefinedCount}`
  );

  // ── 2. Ensure pH Adjusters Category (Acid / Base roles) ───────────────────────
  const phCat = allCategories.find((c) => /^ph adjusters$/i.test(c.name.trim()));
  if (!phCat) throw new Error("pH Adjusters category not found.");

  const phIngredientsToEnsure = [
    {
      matchNames: ["sodium hydroxide 10 solution"],
      internalCode: "CHEM-PH-NAOH10",
      commercialName: "Sodium Hydroxide 10% Solution",
      inciName: "Aqua, Sodium Hydroxide",
      primaryFunction: "Alkaline pH Adjuster & Carbomer Neutralizer (Base)",
      phRole: "base" as const,
      minPercentage: 0.05,
      maxPercentage: 5.0,
      defaultPercentage: 0.5,
      pHMin: 11,
      pHMax: 14,
    },
    {
      matchNames: ["triethanolamine tea", "triethanolamine"],
      internalCode: "CHEM-PH-TEA",
      commercialName: "Triethanolamine (TEA)",
      inciName: "Triethanolamine",
      primaryFunction: "Organic Amine Neutralizer & pH Adjuster (Base)",
      phRole: "base" as const,
      minPercentage: 0.05,
      maxPercentage: 2.5,
      defaultPercentage: 0.5,
      pHMin: 10,
      pHMax: 11.5,
    },
    {
      matchNames: ["l arginine 10 solution", "arginine 10 solution"],
      internalCode: "CHEM-PH-ARGININE10",
      commercialName: "L-Arginine (10% Solution)",
      inciName: "Aqua, Arginine",
      primaryFunction: "Natural Amino-Acid Neutralizer & pH Adjuster (Base)",
      phRole: "base" as const,
      minPercentage: 0.1,
      maxPercentage: 6.0,
      defaultPercentage: 1.0,
      pHMin: 10,
      pHMax: 12,
    },
    {
      matchNames: ["citric acid 20 solution"],
      internalCode: "CHEM-PH-CITRIC20",
      commercialName: "Citric Acid (20% Solution)",
      inciName: "Aqua, Citric Acid",
      primaryFunction: "Acidic pH Adjuster (Acid)",
      phRole: "acid" as const,
      minPercentage: 0.05,
      maxPercentage: 5.0,
      defaultPercentage: 0.3,
      pHMin: 1.5,
      pHMax: 4.0,
    },
    {
      matchNames: ["lactic acid 88 solution"],
      internalCode: "CHEM-PH-LACTIC88",
      commercialName: "Lactic Acid 88% Solution",
      inciName: "Lactic Acid, Aqua",
      primaryFunction: "Acidic pH Adjuster (Acid)",
      phRole: "acid" as const,
      minPercentage: 0.02,
      maxPercentage: 3.0,
      defaultPercentage: 0.2,
      pHMin: 1.5,
      pHMax: 3.5,
    },
  ];

  const refreshedPhIngs = await ingredientModel.find({ categoryId: phCat._id }).lean();
  for (const spec of phIngredientsToEnsure) {
    const existing = refreshedPhIngs.find((i) =>
      spec.matchNames.includes(norm(i.commercialName))
    );
    if (existing && !dryRun) {
      await ingredientModel.updateOne(
        { _id: existing._id },
        {
          $set: {
            primaryFunction: spec.primaryFunction,
            "usageGuidelines.minPercentage": spec.minPercentage,
            "usageGuidelines.maxPercentage": spec.maxPercentage,
            "usageGuidelines.defaultPercentage": spec.defaultPercentage,
            "usageGuidelines.pHMin": spec.pHMin,
            "usageGuidelines.pHMax": spec.pHMax,
            "chemistry.phRole": spec.phRole,
          },
        }
      );
    } else if (!existing && !dryRun) {
      await ingredientModel.findOneAndUpdate(
        { internalCode: spec.internalCode },
        {
          $setOnInsert: {
            commercialName: spec.commercialName,
            inciName: spec.inciName,
            categoryId: phCat._id,
            internalCode: spec.internalCode,
            primaryFunction: spec.primaryFunction,
            keyBenefits: [],
            usageGuidelines: {
              minPercentage: spec.minPercentage,
              maxPercentage: spec.maxPercentage,
              defaultPercentage: spec.defaultPercentage,
              pHMin: spec.pHMin,
              pHMax: spec.pHMax,
              tempStabilityValue: 80,
              solubility: "Water Soluble",
            },
            chemistry: { phRole: spec.phRole },
            originSource: "Identical-Synthetic",
            compatibilityScore: 100,
            certifications: ["Vegan Certified"],
            createdBy,
          },
        },
        { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
      );
    }
  }
  console.log(`✅ Verified all 5 pH Adjusters under "${phCat.name}".`);

  // ── 3. Ensure Template pH & Exclusions ────────────────────────────────────────
  const latestIngredients = await ingredientModel.find({}).select("_id commercialName").lean();
  const ingIdsByNormName = new Map<string, mongoose.Types.ObjectId[]>();
  for (const ing of latestIngredients) {
    const k = norm(ing.commercialName);
    if (!ingIdsByNormName.has(k)) ingIdsByNormName.set(k, []);
    ingIdsByNormName.get(k)!.push(ing._id as mongoose.Types.ObjectId);
  }

  for (const tSpec of TEMPLATE_CHEM_UPDATES) {
    const tpl = await formulaTemplateModel.findOne({ templateName: tSpec.templateName });
    if (!tpl) continue;

    const excludedIdSet = new Set<string>();
    const excludedObjIds: mongoose.Types.ObjectId[] = [];
    for (const exName of tSpec.excludedNames) {
      for (const oid of ingIdsByNormName.get(norm(exName)) || []) {
        if (!excludedIdSet.has(String(oid))) {
          excludedIdSet.add(String(oid));
          excludedObjIds.push(oid);
        }
      }
    }
    for (const ph of tpl.phases) {
      if (!ph.ingredients) continue;
      ph.ingredients = ph.ingredients.filter(
        (item) => !excludedIdSet.has(String(item.ingredientId))
      );
    }
    tpl.targetPhMin = tSpec.targetPhMin;
    tpl.targetPhMax = tSpec.targetPhMax;
    tpl.hasElectrolytes = tSpec.hasElectrolytes;
    tpl.excludedIngredients = excludedObjIds;
    if (!dryRun) await tpl.save();
  }
  console.log(`✅ Verified target pH & exclusions across ${TEMPLATE_CHEM_UPDATES.length} templates.`);

  // ── 4. Upsert All Section 3 Global Compatibility Rules ────────────────────────
  const catCationicEmul = findCatByCode("CAT_CATIONIC_EMULSIFIER");
  const catAnionicSurf = findCatByCode("CAT_ANIONIC_PRIMARY_SURFACTANT");
  const catAnionicEmul = findCatByCode("CAT_ANIONIC_EMULSIFIER");
  const catLipids = findCatByCode("CAT_LIPIDS_OILS_BUTTERS");
  const catAntioxidant = findCatByCode("CAT_ANTIOXIDANT");
  const catAbrasive = findCatByCode("CAT_ABRASIVE_AGENT");
  const catGumPolymer = findCatByCode("CAT_GUM_POLYMER");
  const catFragrance = findCatByCode("CAT_ESSENTIAL_OIL_FRAGRANCE");
  const catSolubiliser = findCatByCode("CAT_SOLUBILISER");
  const catSuperfatting = findCatByCode("CAT_SUPERFATTING_AGENT");
  const catLipidBaseOil = findCatByCode("CAT_LIPID_BASE_OIL_BASED_PRODUCTS");
  const catLipidBaseBodyBalm = findCatByCode("CAT_LIPID_BASE_BODY_BALMS");
  const catLipidBaseLipBalm = findCatByCode("CAT_LIPID_BASE_LIP_BALM");
  const catLipGlossBase = findCatByCode("CAT_LIP_GLOSS_STICK_BASE");
  const catWater = findCatByCode("CAT_WATER");
  const catClay = findCatByCode("CAT_CLAY_OR_CHARCOAL");
  const catChelating = findCatByCode("CAT_CHELATING_AGENT");
  const catPreservative = findCatByCode("CAT_PRESERVATIVE");

  // Clean up old initial rule titles if renamed
  if (!dryRun) {
    await globalRuleModel.deleteMany({
      name: {
        $in: [
          "Cationic vs Anionic Emulsifier Incompatibility",
          "Cationic Emulsifier vs Anionic Primary Surfactant Clash",
        ],
      },
    });
  }

  const desiredGlobalRules: {
    name: string;
    scopeCategory: GlobalRuleScope;
    ruleType: "RESTRICT_COMBINATION" | "REQUIRE_CATEGORY" | "REQUIRE_PHASE";
    conditionCategory?: mongoose.Types.ObjectId | undefined;
    requiredCategory?: mongoose.Types.ObjectId | undefined;
    alternativeRequiredCategory?: mongoose.Types.ObjectId | undefined;
    restrictedCategory?: mongoose.Types.ObjectId | undefined;
    severity: "error" | "warning";
    errorMessage: string;
  }[] = [
    // Section 3a: Safe on ALL Templates
    {
      name: "Cationic Emulsifier vs Anionic Surfactant",
      scopeCategory: "ALL",
      ruleType: "RESTRICT_COMBINATION",
      conditionCategory: catCationicEmul,
      restrictedCategory: catAnionicSurf,
      severity: "error",
      errorMessage:
        "تعارض شحني مباشر: يُمنع دمج المستحلب الكاتيوني مع السرفكتانت الأنيوني الأساسي لمنع الترسب.",
    },
    {
      name: "Cationic Emulsifier vs Anionic Emulsifier",
      scopeCategory: "ALL",
      ruleType: "RESTRICT_COMBINATION",
      conditionCategory: catCationicEmul,
      restrictedCategory: catAnionicEmul,
      severity: "error",
      errorMessage:
        "يُمنع دمج المستحلب الكاتيوني مع المستحلب الأنيوني في نفس التركيبة لتجنب كسر وفصل المستحلب.",
    },
    {
      name: "Lipids Require Antioxidant",
      scopeCategory: "ALL",
      ruleType: "REQUIRE_CATEGORY",
      conditionCategory: catLipids,
      requiredCategory: catAntioxidant,
      severity: "warning",
      errorMessage:
        "تنبيه ثبات: يُنصح بإضافة مضاد أكسدة (Antioxidant مثل Tocopherol) لحماية الزيوت والزبدات من التزنخ.",
    },
    {
      name: "Exfoliating Beads Require Suspending Gum",
      scopeCategory: "ALL",
      ruleType: "REQUIRE_CATEGORY",
      conditionCategory: catAbrasive,
      requiredCategory: catGumPolymer,
      severity: "warning",
      errorMessage:
        "تنبيه تعليق: في التركيبات غير اللامائية، تأكد من وجود صمغ/بوليمر تعليق (Gum/Polymer) لمنع ترسب حبيبات التقشير.",
    },
    // Section 3b: Scoped Rules
    {
      name: "Fragrance requires Solubiliser (Aqueous)",
      scopeCategory: "AQUEOUS_CLEAR",
      ruleType: "REQUIRE_CATEGORY",
      conditionCategory: catFragrance,
      requiredCategory: catSolubiliser,
      severity: "error",
      errorMessage:
        "في القوالب المائية الصافية، يجب إضافة مذيب عطور (Solubiliser) مع العطر أو الزيت العطري لمنع انفصال الزيت على السطح.",
    },
    {
      name: "Fragrance requires Superfatting/Solubiliser (Foaming)",
      scopeCategory: "FOAMING_WASH",
      ruleType: "REQUIRE_CATEGORY",
      conditionCategory: catFragrance,
      requiredCategory: catSuperfatting,
      alternativeRequiredCategory: catSolubiliser,
      severity: "error",
      errorMessage:
        "في الشامبوهات والغسولات الرغوية، يجب إذابة العطر/الزيت العطري في Superfatting agent أو Solubiliser للحفاظ على اللزوجة والشفافية.",
    },
    {
      name: "No Water in Anhydrous (Oil Base)",
      scopeCategory: "ANHYDROUS",
      ruleType: "RESTRICT_COMBINATION",
      conditionCategory: catLipidBaseOil,
      restrictedCategory: catWater,
      severity: "error",
      errorMessage: "قالب زيتي لامائي (Anhydrous)؛ يُمنع إضافة الماء في هذه التركيبة.",
    },
    {
      name: "No Water in Anhydrous (Body Balms)",
      scopeCategory: "ANHYDROUS",
      ruleType: "RESTRICT_COMBINATION",
      conditionCategory: catLipidBaseBodyBalm,
      restrictedCategory: catWater,
      severity: "error",
      errorMessage: "قالب بلسم لامائي (Anhydrous Balm)؛ يُمنع إضافة الماء بدون نظام استحلاب وحفظ.",
    },
    {
      name: "No Water in Anhydrous (Lip Balms & Gloss/Sticks)",
      scopeCategory: "ANHYDROUS",
      ruleType: "RESTRICT_COMBINATION",
      conditionCategory: catLipidBaseLipBalm || catLipGlossBase,
      restrictedCategory: catWater,
      severity: "error",
      errorMessage: "قالب شفاه/ستيك لامائي؛ يُمنع إضافة الماء في هذه التركيبة.",
    },
    {
      name: "Clay Requires Chelating Agent",
      scopeCategory: "WATER_CONTAINING",
      ruleType: "REQUIRE_CATEGORY",
      conditionCategory: catClay,
      requiredCategory: catChelating,
      severity: "warning",
      errorMessage:
        "تنبيه ثبات ميكروبي: الطين والفحم غنيان بالأيونات المعدنية؛ يُنصح بشدة بإضافة عامل تمخلب (Chelating agent) لدعم كفاءة المادة الحافظة.",
    },
    {
      name: "Water Formulas Require Preservative",
      scopeCategory: "WATER_CONTAINING",
      ruleType: "REQUIRE_CATEGORY",
      conditionCategory: catWater,
      requiredCategory: catPreservative,
      severity: "error",
      errorMessage:
        "حماية ميكروبية إلزامية: أي تركيبة تحتوي على ماء يجب أن تتضمن مادة حافظة واسعة الطيف (Preservative).",
    },
  ];

  let upsertedRules = 0;
  for (const r of desiredGlobalRules) {
    if (!r.conditionCategory) continue;
    if (r.ruleType === "REQUIRE_CATEGORY" && !r.requiredCategory) continue;
    if (r.ruleType === "RESTRICT_COMBINATION" && !r.restrictedCategory) continue;
    upsertedRules++;
    if (!dryRun) {
      await globalRuleModel.findOneAndUpdate(
        { name: r.name },
        {
          $set: {
            name: r.name,
            scopeCategory: r.scopeCategory,
            ruleType: r.ruleType,
            conditionCategory: r.conditionCategory,
            ...(r.requiredCategory ? { requiredCategory: r.requiredCategory } : {}),
            ...(r.alternativeRequiredCategory
              ? { alternativeRequiredCategory: r.alternativeRequiredCategory }
              : {}),
            ...(r.restrictedCategory ? { restrictedCategory: r.restrictedCategory } : {}),
            severity: r.severity,
            errorMessage: r.errorMessage,
          },
          $setOnInsert: {
            activeStatus: true,
            createdBy,
          },
        },
        { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
      );
    }
  }

  console.log(`✅ Upserted ${upsertedRules} Global Compatibility Rules (Section 3a + 3b).`);
  console.log(`\n🎉 Complete migration finished!`);
  await mongoose.disconnect();
  process.exit(0);
}

run().catch((err) => {
  console.error("❌ Migration failed:", err);
  process.exit(1);
});
