import dotenv from "dotenv";
import mongoose from "mongoose";
import { ingredientCategoryModel } from "./modules/DB/models/ingredientCategory.model.js";
import {
  ingredientModel,
  type IChemistryMetadata,
} from "./modules/DB/models/ingredient.model.js";
import { formulaTemplateModel } from "./modules/DB/models/formulaTemplate.model.js";
import { globalRuleModel } from "./modules/DB/models/globalRule.model.js";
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
      charge: "anionic",
    },
  },
  {
    matchers: ["hydroxyethylcellulose", "xanthan gum"],
    pHMin: 2.0,
    pHMax: 12.0,
    chemistry: {
      dispersionMethod: "humectant_slurry",
      requiresNeutralization: false,
      electrolyteSensitive: false,
      heatSensitive: false,
    },
  },
  {
    matchers: [
      "acacia and xanthan gum solagum ax",
      "caesalpinia spinosa gum solagum tara",
      "guar gum",
      "hydroxypropyl methyl cellulose",
      "hydroxypropyl starch phosphate",
      "prebiulin c90",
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
    },
  },
];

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
    excludedNames: [
      "Carbomer (Carbomer 980)",
      "Carbomer 980",
      "Carrageenan Gum",
    ],
  },
  // Remaining aqueous templates in the 15-template suite (accurate target pH ranges)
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

  console.log(`\n🧪 Running Chemistry Metadata & pH Adjusters Migration`);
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

  // ── 1. Update Gum/Polymer + duplicates + Cationic/Anionic Emulsifier charges ─
  const allIngredients = await ingredientModel.find({}).lean();
  let gumUpdatedCount = 0;
  let chargeTaggedCount = 0;

  for (const ing of allIngredients) {
    const nName = norm(ing.commercialName);
    const cat = catById.get(String(ing.categoryId));
    const catNorm = norm(`${cat?.name || ""} ${cat?.code || ""}`);

    const matchedSpec = GUM_SPECS.find((s) => s.matchers.includes(nName));
    if (matchedSpec) {
      gumUpdatedCount++;
      if (!dryRun) {
        await ingredientModel.updateOne(
          { _id: ing._id },
          {
            $set: {
              "usageGuidelines.pHMin": matchedSpec.pHMin,
              "usageGuidelines.pHMax": matchedSpec.pHMax,
              chemistry: matchedSpec.chemistry,
            },
          }
        );
      }
      console.log(
        `   ✔ Gum metadata: "${ing.commercialName}" [${cat?.name}] -> ${matchedSpec.chemistry.dispersionMethod}, pH ${matchedSpec.pHMin}-${matchedSpec.pHMax}${matchedSpec.chemistry.charge ? `, charge=${matchedSpec.chemistry.charge}` : ""}`
      );
      continue;
    }

    // Tag Cationic emulsifier & Anionic emulsifier ingredients with charge for universal charge-clash detection
    if (catNorm.includes("cationic emulsifier")) {
      chargeTaggedCount++;
      if (!dryRun) {
        await ingredientModel.updateOne(
          { _id: ing._id },
          { $set: { "chemistry.charge": "cationic" } }
        );
      }
    } else if (catNorm.includes("anionic emulsifier")) {
      chargeTaggedCount++;
      if (!dryRun) {
        await ingredientModel.updateOne(
          { _id: ing._id },
          { $set: { "chemistry.charge": "anionic" } }
        );
      }
    }
  }
  console.log(
    `✅ Updated ${gumUpdatedCount} Gum/Polymer docs (including cross-category duplicates) and tagged ${chargeTaggedCount} ionic emulsifiers.`
  );

  // ── 2. Reuse existing "pH Adjusters" category & ensure 4 core pH Adjusters ───
  let phCat = allCategories.find((c) => /^ph adjusters$/i.test(c.name.trim()));
  if (!phCat && !dryRun) {
    const createdCat = await ingredientCategoryModel.create({
      code: "CAT_PH_ADJUSTERS",
      name: "pH Adjusters",
      description: "Acidic and basic pH adjusters and polymer neutralizers.",
      iconEnum: "Flask",
      displayOrder: 95,
      activeStatus: true,
    });
    phCat = createdCat.toObject() as any;
  }
  if (!phCat) throw new Error("pH Adjusters category not found.");
  console.log(`✅ Using existing category "${phCat.name}" (${phCat._id})`);

  const phIngredientsToEnsure = [
    {
      matchNames: ["sodium hydroxide 10 solution", "sodium hydroxide 10 solution naoh 10"],
      internalCode: "CHEM-PH-NAOH10",
      commercialName: "Sodium Hydroxide 10% Solution",
      inciName: "Aqua, Sodium Hydroxide",
      primaryFunction: "Alkaline pH Adjuster & Carbomer Neutralizer (Base)",
      technicalDescription:
        "10% w/w aqueous NaOH solution for raising pH and neutralizing Carbomer/acrylate polymers (~4 g of 10% NaOH solution per 1 g Carbomer 980 powder as starting guideline).",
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
      technicalDescription:
        "Mild organic base widely used to neutralize Carbomer polymers into crystal-clear hydroalcoholic or aqueous gels (~1.3–1.5 g TEA per 1 g Carbomer 980).",
      phRole: "base" as const,
      minPercentage: 0.05,
      maxPercentage: 2.5,
      defaultPercentage: 0.5,
      pHMin: 10,
      pHMax: 11.5,
    },
    {
      matchNames: ["l arginine 10 solution", "arginine 10 solution", "l arginine"],
      internalCode: "CHEM-PH-ARGININE10",
      commercialName: "L-Arginine (10% Solution)",
      inciName: "Aqua, Arginine",
      primaryFunction: "Natural Amino-Acid Neutralizer & pH Adjuster (Base)",
      technicalDescription:
        "Natural amino-acid alkaline solution (10% w/w) for gentle pH elevation and natural-leaning Carbomer neutralization.",
      phRole: "base" as const,
      minPercentage: 0.1,
      maxPercentage: 6.0,
      defaultPercentage: 1.0,
      pHMin: 10,
      pHMax: 12,
    },
    {
      matchNames: ["citric acid 20 solution", "citric acid"],
      internalCode: "CHEM-PH-CITRIC20",
      commercialName: "Citric Acid (20% Solution)",
      inciName: "Aqua, Citric Acid",
      primaryFunction: "Acidic pH Adjuster (Acid)",
      technicalDescription:
        "20% w/w aqueous citric acid solution added dropwise to lower formulation pH into skin/hair physiological range.",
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
      technicalDescription: "Concentrated 88% lactic acid solution for lowering formulation pH.",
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
    if (existing) {
      if (!dryRun) {
        await ingredientModel.updateOne(
          { _id: existing._id },
          {
            $set: {
              primaryFunction: spec.primaryFunction,
              technicalDescription: existing.technicalDescription || spec.technicalDescription,
              "usageGuidelines.minPercentage": spec.minPercentage,
              "usageGuidelines.maxPercentage": spec.maxPercentage,
              "usageGuidelines.defaultPercentage": spec.defaultPercentage,
              "usageGuidelines.pHMin": spec.pHMin,
              "usageGuidelines.pHMax": spec.pHMax,
              "usageGuidelines.solubility": "Water Soluble",
              "chemistry.phRole": spec.phRole,
            },
          }
        );
      }
      console.log(`   ✔ Updated existing pH Adjuster: "${existing.commercialName}" [phRole=${spec.phRole}]`);
    } else {
      if (!dryRun) {
        await ingredientModel.findOneAndUpdate(
          { internalCode: spec.internalCode },
          {
            $setOnInsert: {
              commercialName: spec.commercialName,
              inciName: spec.inciName,
              categoryId: phCat._id,
              internalCode: spec.internalCode,
              primaryFunction: spec.primaryFunction,
              technicalDescription: spec.technicalDescription,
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
              chemistry: {
                phRole: spec.phRole,
              },
              originSource: "Identical-Synthetic",
              compatibilityScore: 100,
              certifications: ["Vegan Certified"],
              createdBy,
            },
          },
          { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
        );
      }
      console.log(`   ➕ Added missing pH Adjuster: "${spec.commercialName}" [phRole=${spec.phRole}]`);
    }
  }

  // ── 3. Update Templates with targetPhMin/Max, hasElectrolytes, excludedIngredients
  const latestIngredients = await ingredientModel.find({}).select("_id commercialName").lean();
  const ingIdsByNormName = new Map<string, mongoose.Types.ObjectId[]>();
  for (const ing of latestIngredients) {
    const k = norm(ing.commercialName);
    if (!ingIdsByNormName.has(k)) ingIdsByNormName.set(k, []);
    ingIdsByNormName.get(k)!.push(ing._id as mongoose.Types.ObjectId);
  }

  for (const tSpec of TEMPLATE_CHEM_UPDATES) {
    const tpl = await formulaTemplateModel.findOne({ templateName: tSpec.templateName });
    if (!tpl) {
      console.warn(`   ⚠️ Template not found: "${tSpec.templateName}"`);
      continue;
    }

    const excludedIdSet = new Set<string>();
    const excludedObjIds: mongoose.Types.ObjectId[] = [];
    for (const exName of tSpec.excludedNames) {
      const ids = ingIdsByNormName.get(norm(exName)) || [];
      for (const oid of ids) {
        if (!excludedIdSet.has(String(oid))) {
          excludedIdSet.add(String(oid));
          excludedObjIds.push(oid);
        }
      }
    }

    let prunedFromPhases = 0;
    for (const ph of tpl.phases) {
      if (!ph.ingredients) continue;
      const before = ph.ingredients.length;
      ph.ingredients = ph.ingredients.filter(
        (item) => !excludedIdSet.has(String(item.ingredientId))
      );
      prunedFromPhases += before - ph.ingredients.length;
    }

    tpl.targetPhMin = tSpec.targetPhMin;
    tpl.targetPhMax = tSpec.targetPhMax;
    tpl.hasElectrolytes = tSpec.hasElectrolytes;
    tpl.excludedIngredients = excludedObjIds;

    if (!dryRun) {
      await tpl.save();
    }
    console.log(
      `   ✔ Template "${tSpec.templateName}": pH ${tSpec.targetPhMin}-${tSpec.targetPhMax} | electrolytes=${tSpec.hasElectrolytes} | excluded=${excludedObjIds.length} IDs (pruned ${prunedFromPhases} from phases)`
    );
  }

  // ── 4. Seed initial Global Compatibility Rules (if none exist yet) ───────────
  const existingGlobalCount = await globalRuleModel.countDocuments({});
  if (existingGlobalCount === 0) {
    const findCat = (code: string) =>
      allCategories.find((c) => c.code?.toUpperCase() === code)?. _id;
    const catCationic = findCat("CAT_CATIONIC_EMULSIFIER");
    const catAnionicEmul = findCat("CAT_ANIONIC_EMULSIFIER");
    const catAnionicSurf = findCat("CAT_ANIONIC_PRIMARY_SURFACTANT");

    const seedRules = [
      catCationic &&
        catAnionicEmul && {
          name: "Cationic vs Anionic Emulsifier Incompatibility",
          scopeCategory: "ALL" as const,
          ruleType: "RESTRICT_COMBINATION" as const,
          conditionCategory: catCationic,
          restrictedCategory: catAnionicEmul,
          severity: "error" as const,
          errorMessage:
            "يُمنع دمج المستحلب الكاتيوني مع المستحلب الأنيوني في نفس التركيبة لتجنب الترسب وفصل المستحلب.",
          activeStatus: true,
          createdBy,
        },
      catCationic &&
        catAnionicSurf && {
          name: "Cationic Emulsifier vs Anionic Primary Surfactant Clash",
          scopeCategory: "ALL" as const,
          ruleType: "RESTRICT_COMBINATION" as const,
          conditionCategory: catCationic,
          restrictedCategory: catAnionicSurf,
          severity: "error" as const,
          errorMessage:
            "تعارض شحني مباشر: لا تجمع بين المستحلب الكاتيوني والسرفكتانت الأنيوني الأساسي.",
          activeStatus: true,
          createdBy,
        },
    ].filter(Boolean);

    if (!dryRun && seedRules.length > 0) {
      await globalRuleModel.insertMany(seedRules);
    }
    console.log(`✅ Seeded ${seedRules.length} initial Global Compatibility Rules in MongoDB.`);
  } else {
    console.log(`✅ Found ${existingGlobalCount} existing Global Compatibility Rules in MongoDB.`);
  }

  console.log(`\n🎉 Migration completed successfully!`);
  await mongoose.disconnect();
  process.exit(0);
}

run().catch((err) => {
  console.error("❌ Migration failed:", err);
  process.exit(1);
});
