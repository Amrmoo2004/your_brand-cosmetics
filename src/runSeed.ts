import dotenv from "dotenv";
import mongoose from "mongoose";
import {
  ingredientCategoryModel,
  type CategoryIcon,
} from "./modules/DB/models/ingredientCategory.model.js";
import { ingredientModel } from "./modules/DB/models/ingredient.model.js";
import { userModel } from "./modules/DB/models/user.model.js";
import { seedIngredients } from "./ingredients.seed.js";

dotenv.config();

interface SeedCategoryInput {
  name: string;
  code: string;
  displayOrder: number;
  iconEnum: CategoryIcon;
  activeStatus: boolean;
}

const seedCategories: SeedCategoryInput[] = [
  { name: "Water Phase", code: "WP", displayOrder: 1, iconEnum: "Water", activeStatus: true },
  { name: "Oil Phase", code: "OP", displayOrder: 2, iconEnum: "Oil", activeStatus: true },
  { name: "Emulsifiers", code: "EM", displayOrder: 3, iconEnum: "Flask", activeStatus: true },
  { name: "Active Phase", code: "AP", displayOrder: 4, iconEnum: "Leaf", activeStatus: true },
  { name: "Surfactants", code: "SF", displayOrder: 5, iconEnum: "Snowflake", activeStatus: true },
  { name: "Preservatives", code: "PR", displayOrder: 6, iconEnum: "Shield", activeStatus: true },
  { name: "pH Adjusters", code: "PH", displayOrder: 7, iconEnum: "Flask", activeStatus: true },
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

  // 1. Seed Categories (Upsert to avoid duplicates)
  const categoryMap = new Map<string, mongoose.Types.ObjectId>();
  for (const cat of seedCategories) {
    const doc = await ingredientCategoryModel.findOneAndUpdate(
      { code: cat.code },
      { ...cat, createdBy },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
    );
    categoryMap.set(cat.code, doc._id);
  }

  // 2. Seed Ingredients
  for (const { categoryCode, isPrimarySolvent: _isPrimarySolvent, ...ingData } of seedIngredients) {
    const categoryId = categoryMap.get(categoryCode);
    if (!categoryId) {
      throw new Error(`Category code ${categoryCode} not found in categoryMap`);
    }

    await ingredientModel.findOneAndUpdate(
      { internalCode: ingData.internalCode },
      { ...ingData, categoryId, createdBy },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
    );
  }

  console.log(
    `✅ Seeded ${seedCategories.length} categories and ${seedIngredients.length} ingredients successfully!`
  );
  await mongoose.disconnect();
  process.exit(0);
}

run().catch((err) => {
  console.error("❌ Seed failed:", err);
  process.exit(1);
});
