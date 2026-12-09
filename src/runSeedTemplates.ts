import dotenv from "dotenv";
import mongoose from "mongoose";
import { ingredientModel } from "./modules/DB/models/ingredient.model.js";
import { formulaTemplateModel } from "./modules/DB/models/formulaTemplate.model.js";
import { subscriptionPackageModel } from "./modules/DB/models/subscriptionPackage.model.js";
import { userModel } from "./modules/DB/models/user.model.js";

dotenv.config();

interface SeedTemplateIngredient {
  internalCode: string;
  minPercentage: number;
  maxPercentage: number;
  isRequired: boolean;
}

interface SeedTemplatePhase {
  phaseName: string;
  minPercentage: number;
  maxPercentage: number;
  minItems: number;
  maxItems: number;
  ingredients: SeedTemplateIngredient[];
}

interface SeedTemplateInput {
  templateName: string;
  category: string;
  formulaType: string;
  description: string;
  phases: SeedTemplatePhase[];
  methodSteps: string[];
}

const seedTemplates: SeedTemplateInput[] = [
  {
    templateName: "Vitamin C Brightening Serum",
    category: "Skincare",
    formulaType: "Serum",
    description:
      "High-performance brightening serum powered by 3-O-Ethyl Ascorbic Acid, Pro-Vitamin B5, and biomimetic Squalane for radiant, even-toned skin.",
    phases: [
      {
        phaseName: "Water Phase",
        minPercentage: 65,
        maxPercentage: 85,
        minItems: 2,
        maxItems: 4,
        ingredients: [
          { internalCode: "ING-00001", minPercentage: 72, maxPercentage: 82, isRequired: true },
          { internalCode: "ING-00002", minPercentage: 1, maxPercentage: 8, isRequired: true },
          { internalCode: "ING-00003", minPercentage: 1, maxPercentage: 10, isRequired: true },
          { internalCode: "ING-00004", minPercentage: 0.1, maxPercentage: 1, isRequired: false },
        ],
      },
      {
        phaseName: "Active Phase",
        minPercentage: 10,
        maxPercentage: 25,
        minItems: 1,
        maxItems: 4,
        ingredients: [
          { internalCode: "ING-00012", minPercentage: 5, maxPercentage: 15, isRequired: true },
          { internalCode: "ING-00015", minPercentage: 0.5, maxPercentage: 5, isRequired: true },
          { internalCode: "ING-00014", minPercentage: 5, maxPercentage: 20, isRequired: false },
          { internalCode: "ING-00016", minPercentage: 0.1, maxPercentage: 1, isRequired: false },
        ],
      },
      {
        phaseName: "Oil Phase",
        minPercentage: 3,
        maxPercentage: 10,
        minItems: 1,
        maxItems: 2,
        ingredients: [
          { internalCode: "ING-00005", minPercentage: 2, maxPercentage: 8, isRequired: true },
          { internalCode: "ING-00008", minPercentage: 1, maxPercentage: 5, isRequired: false },
        ],
      },
      {
        phaseName: "Preservatives & pH",
        minPercentage: 0.5,
        maxPercentage: 3,
        minItems: 1,
        maxItems: 2,
        ingredients: [
          { internalCode: "ING-00020", minPercentage: 0.5, maxPercentage: 1.0, isRequired: true },
          { internalCode: "ING-00022", minPercentage: 0.05, maxPercentage: 2.0, isRequired: false },
        ],
      },
    ],
    methodSteps: [
      "Weigh Phase A (Water Phase) ingredients into the main beaker and mix at 300 RPM until completely uniform.",
      "Pre-disperse Vitamin C (3-O-Ethyl Ascorbic Acid) and D-Panthenol into Phase A at room temperature (below 40°C) until fully dissolved.",
      "Slowly add Phase C (Oil Phase) under moderate shear homogenization for 3–5 minutes until a smooth, uniform serum forms.",
      "Add Phase D (Euxyl PE 9010) and mix gently. Check pH and adjust to 4.2–5.0 using Citric Acid 20% solution if needed.",
    ],
  },
  {
    templateName: "Barrier Repair Moisturizing Cream",
    category: "Skincare",
    formulaType: "Cream",
    description:
      "Rich O/W biomimetic emulsion with Olivem 1000, Shea Butter, MCT Oil, and Niacinamide PC designed to restore skin barrier hydration.",
    phases: [
      {
        phaseName: "Water Phase",
        minPercentage: 60,
        maxPercentage: 80,
        minItems: 2,
        maxItems: 3,
        ingredients: [
          { internalCode: "ING-00001", minPercentage: 60, maxPercentage: 78, isRequired: true },
          { internalCode: "ING-00002", minPercentage: 2, maxPercentage: 8, isRequired: true },
          { internalCode: "ING-00004", minPercentage: 0.2, maxPercentage: 0.8, isRequired: false },
        ],
      },
      {
        phaseName: "Oil & Emulsifier Phase",
        minPercentage: 12,
        maxPercentage: 28,
        minItems: 3,
        maxItems: 5,
        ingredients: [
          { internalCode: "ING-00006", minPercentage: 4, maxPercentage: 12, isRequired: true },
          { internalCode: "ING-00007", minPercentage: 3.5, maxPercentage: 8, isRequired: true },
          { internalCode: "ING-00009", minPercentage: 3, maxPercentage: 7, isRequired: true },
          { internalCode: "ING-00011", minPercentage: 1, maxPercentage: 4, isRequired: true },
          { internalCode: "ING-00005", minPercentage: 1, maxPercentage: 8, isRequired: false },
        ],
      },
      {
        phaseName: "Cool-Down Actives",
        minPercentage: 3,
        maxPercentage: 12,
        minItems: 2,
        maxItems: 3,
        ingredients: [
          { internalCode: "ING-00013", minPercentage: 2, maxPercentage: 8, isRequired: true },
          { internalCode: "ING-00016", minPercentage: 0.2, maxPercentage: 1.0, isRequired: true },
          { internalCode: "ING-00015", minPercentage: 0.5, maxPercentage: 4.0, isRequired: false },
        ],
      },
      {
        phaseName: "Preservatives",
        minPercentage: 0.5,
        maxPercentage: 1.5,
        minItems: 1,
        maxItems: 1,
        ingredients: [
          { internalCode: "ING-00020", minPercentage: 0.5, maxPercentage: 1.0, isRequired: true },
          { internalCode: "ING-00021", minPercentage: 0.1, maxPercentage: 0.5, isRequired: false },
        ],
      },
    ],
    methodSteps: [
      "Heat Phase A (Water Phase) and Phase B (Oil & Emulsifier Phase) in separate vessels to 75°C until all waxes and emulsifiers are fully melted.",
      "Slowly pour Phase B into Phase A while homogenizing at high shear for 3–5 minutes to form a glossy O/W emulsion.",
      "Begin cooling with gentle propeller mixing. Once temperature drops below 40°C, add Phase C (Niacinamide PC pre-dissolved, Vitamin E, and optional Panthenol).",
      "Add Phase D (Preservative), mix until uniform, verify final pH (5.5–6.2), and package.",
    ],
  },
  {
    templateName: "Gentle Sulfate-Free Facial Cleanser",
    category: "Cleansing",
    formulaType: "Cleanser",
    description:
      "Ultra-mild, biodegradable daily facial wash using Decyl Glucoside and CAPB with soothing Pro-Vitamin B5 for sensitive skin.",
    phases: [
      {
        phaseName: "Water Phase",
        minPercentage: 65,
        maxPercentage: 85,
        minItems: 2,
        maxItems: 3,
        ingredients: [
          { internalCode: "ING-00001", minPercentage: 72.3, maxPercentage: 82, isRequired: true },
          { internalCode: "ING-00002", minPercentage: 2, maxPercentage: 8, isRequired: true },
          { internalCode: "ING-00004", minPercentage: 0.2, maxPercentage: 1.0, isRequired: false },
        ],
      },
      {
        phaseName: "Surfactant Phase",
        minPercentage: 12,
        maxPercentage: 30,
        minItems: 1,
        maxItems: 2,
        ingredients: [
          { internalCode: "ING-00019", minPercentage: 8, maxPercentage: 20, isRequired: true },
          { internalCode: "ING-00018", minPercentage: 4, maxPercentage: 12, isRequired: true },
        ],
      },
      {
        phaseName: "Soothing, Preservative & pH",
        minPercentage: 1.5,
        maxPercentage: 6,
        minItems: 2,
        maxItems: 3,
        ingredients: [
          { internalCode: "ING-00015", minPercentage: 1, maxPercentage: 4, isRequired: true },
          { internalCode: "ING-00021", minPercentage: 0.2, maxPercentage: 0.5, isRequired: true },
          { internalCode: "ING-00022", minPercentage: 0.1, maxPercentage: 1.0, isRequired: true },
        ],
      },
    ],
    methodSteps: [
      "Combine Phase A (Purified Water and Glycerin) in the main mixing vessel and stir gently (if using Xanthan Gum, hydrate thoroughly first).",
      "Slowly add Phase B surfactants (Decyl Glucoside then CAPB) under low-speed stirring to minimize foaming.",
      "Add D-Panthenol and Liquid Germall Plus, stirring gently until clear and homogeneous.",
      "Adjust final pH to 5.0–5.5 using Citric Acid 20% solution and allow air bubbles to settle before filling.",
    ],
  },
  {
    templateName: "Salicylic Acid 2% BHA Clarifying Serum",
    category: "Skincare",
    formulaType: "Serum",
    description:
      "Targeted pore-clearing BHA serum formulated with 2% Salicylic Acid, bio-based Propanediol, and soothing Panthenol at optimal exfoliating pH.",
    phases: [
      {
        phaseName: "Solvent & Water Phase",
        minPercentage: 75,
        maxPercentage: 95,
        minItems: 2,
        maxItems: 4,
        ingredients: [
          { internalCode: "ING-00001", minPercentage: 84.8, maxPercentage: 92, isRequired: true },
          { internalCode: "ING-00003", minPercentage: 4, maxPercentage: 12, isRequired: true },
          { internalCode: "ING-00002", minPercentage: 2, maxPercentage: 8, isRequired: true },
          { internalCode: "ING-00004", minPercentage: 0.1, maxPercentage: 0.8, isRequired: false },
        ],
      },
      {
        phaseName: "Active Phase",
        minPercentage: 2,
        maxPercentage: 10,
        minItems: 1,
        maxItems: 3,
        ingredients: [
          { internalCode: "ING-00017", minPercentage: 0.5, maxPercentage: 2.0, isRequired: true },
          { internalCode: "ING-00015", minPercentage: 1, maxPercentage: 4, isRequired: true },
          { internalCode: "ING-00013", minPercentage: 1, maxPercentage: 5, isRequired: false },
        ],
      },
      {
        phaseName: "Preservative & pH",
        minPercentage: 0.5,
        maxPercentage: 2.5,
        minItems: 2,
        maxItems: 2,
        ingredients: [
          { internalCode: "ING-00020", minPercentage: 0.5, maxPercentage: 1.0, isRequired: true },
          { internalCode: "ING-00022", minPercentage: 0.1, maxPercentage: 1.5, isRequired: true },
        ],
      },
    ],
    methodSteps: [
      "Warm Zemea Propanediol gently to 50°C and dissolve Salicylic Acid USP completely until crystal clear.",
      "Combine Purified Water, Glycerin, and D-Panthenol in the main beaker and mix until homogeneous.",
      "Slowly add the Salicylic Acid/Propanediol premix into the aqueous phase under steady agitation and cool below 40°C.",
      "Add Euxyl PE 9010, verify final pH is within 3.4–3.8 using Citric Acid 20% solution, and filter before filling.",
    ],
  },
];

async function run() {
  const uri = process.env.MONGO_URI || process.env.DB_URI;
  if (!uri) {
    throw new Error("Missing MONGO_URI (or DB_URI) in .env");
  }

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 30000 });
  console.log("Connected to MongoDB");

  const adminUser =
    (await userModel.findOne({ role: "admin" })) || (await userModel.findOne());
  const createdBy = adminUser ? adminUser._id : new mongoose.Types.ObjectId();

  // Prefer a package that an active subscriber already owns so they can test immediately
  const subscribedUser = await userModel.findOne({
    planStatus: "active",
    "purchasedPackages.0": { $exists: true },
  });

  let targetPackageId: mongoose.Types.ObjectId | null = null;
  let targetPackageName = "";

  if (subscribedUser && subscribedUser.purchasedPackages.length > 0) {
    const pkg = await subscriptionPackageModel.findById(
      subscribedUser.purchasedPackages[0]
    );
    if (pkg) {
      targetPackageId = pkg._id;
      targetPackageName = pkg.name;
    }
  }

  if (!targetPackageId) {
    const firstPkg = await subscriptionPackageModel.findOne({ activeStatus: true })
      || (await subscriptionPackageModel.findOne());
    if (!firstPkg) {
      throw new Error(
        "No SubscriptionPackage found in MongoDB. Create a package in Admin > Billing first."
      );
    }
    targetPackageId = firstPkg._id;
    targetPackageName = firstPkg.name;
  }

  // Map internalCode -> ingredient _id
  const allIngredients = await ingredientModel.find({});
  const ingMap = new Map<string, mongoose.Types.ObjectId>();
  for (const ing of allIngredients) {
    ingMap.set(ing.internalCode, ing._id);
  }

  for (const tpl of seedTemplates) {
    const mappedPhases = tpl.phases.map((p) => ({
      phaseName: p.phaseName,
      minPercentage: p.minPercentage,
      maxPercentage: p.maxPercentage,
      minItems: p.minItems,
      maxItems: p.maxItems,
      allowedCategories: [],
      ingredients: p.ingredients.map((item) => {
        const ingredientId = ingMap.get(item.internalCode);
        if (!ingredientId) {
          throw new Error(
            `Ingredient ${item.internalCode} not found in DB. Run runSeed.js first.`
          );
        }
        return {
          ingredientId,
          minPercentage: item.minPercentage,
          maxPercentage: item.maxPercentage,
          isRequired: item.isRequired,
        };
      }),
    }));

    await formulaTemplateModel.findOneAndUpdate(
      { templateName: tpl.templateName },
      {
        templateName: tpl.templateName,
        category: tpl.category,
        formulaType: tpl.formulaType,
        packageId: targetPackageId,
        description: tpl.description,
        phases: mappedPhases,
        compatibilityRules: [],
        methodSteps: tpl.methodSteps,
        activeStatus: true,
        createdBy,
      },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
    );
  }

  console.log(
    `✅ Seeded ${seedTemplates.length} Formula Templates linked to package "${targetPackageName}" (${targetPackageId})!`
  );
  await mongoose.disconnect();
  process.exit(0);
}

run().catch((err) => {
  console.error("❌ Template seed failed:", err);
  process.exit(1);
});
