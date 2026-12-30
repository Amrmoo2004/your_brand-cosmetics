/**
 * Safe Production Cleanup & Bulk Category Update Script (2026-12-30)
 *
 * Usage (runs in DRY-RUN mode by default):
 *   MONGO_URI="mongodb+srv://..." node scripts/fix-ingredients-2026-12-30.mjs --json /path/to/ingredients-cleaned-all-2026-12-30.json
 *
 * To actually apply changes:
 *   MONGO_URI="mongodb+srv://..." node scripts/fix-ingredients-2026-12-30.mjs --json /path/to/ingredients-cleaned-all-2026-12-30.json --apply
 */

import fs from "fs";
import dotenv from "dotenv";
import mongoose from "mongoose";

dotenv.config();

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const jsonArgIdx = args.indexOf("--json");
const JSON_PATH =
  jsonArgIdx !== -1 && args[jsonArgIdx + 1]
    ? args[jsonArgIdx + 1]
    : "c:/Users/amrmo/Downloads/ingredients-cleaned-all-2026-12-30.json";

const TARGET_CATEGORY_IDS = new Set([
  "6b34f40e295d44d465d41856", // Actives(oil-soluble)
  "6b1b1b92682de6ba9c613720", // Gum/rheology modifier
  "6b1af5c0682de6ba9c612841", // Clay or Charcoal
]);

async function main() {
  const mongoUri = process.env.MONGO_URI;
  if (!mongoUri) {
    throw new Error("MONGO_URI is not set in environment or .env");
  }
  if (!fs.existsSync(JSON_PATH)) {
    throw new Error(`Cleaned JSON file not found at: ${JSON_PATH}`);
  }

  const cleaned = JSON.parse(fs.readFileSync(JSON_PATH, "utf8"));
  if (!Array.isArray(cleaned) || cleaned.length === 0) {
    throw new Error("Cleaned JSON file must be a non-empty array.");
  }

  const cleanedById = new Map();
  for (const item of cleaned) {
    const id = String(item.id || item._id || "").trim();
    if (id.length === 24) cleanedById.set(id, item);
  }

  await mongoose.connect(mongoUri);
  const db = mongoose.connection.db;
  const ingredientsCol = db.collection("ingredients");
  const categoriesCol = db.collection("ingredientcategories");
  const formulasCol = db.collection("formulas");
  const templatesCol = db.collection("formulatemplates");

  const totalBefore = await ingredientsCol.countDocuments();
  console.log(`Mode: ${APPLY ? "APPLY (LIVE WRITE)" : "DRY-RUN (READ ONLY)"}`);
  console.log(`Total ingredients currently in DB: ${totalBefore}`);
  console.log(`Total cleaned JSON IDs: ${cleanedById.size}`);

  const allDocs = await ingredientsCol
    .find({}, { projection: { _id: 1, commercialName: 1, categoryId: 1, createdAt: 1 } })
    .toArray();

  const keptDocs = [];
  const extraDocs = [];
  for (const doc of allDocs) {
    if (cleanedById.has(String(doc._id))) {
      keptDocs.push(doc);
    } else {
      extraDocs.push(doc);
    }
  }

  console.log(`Matched original docs in DB: ${keptDocs.length}`);
  console.log(`Extra / duplicate docs NOT in cleaned JSON: ${extraDocs.length}`);

  if (keptDocs.length !== cleanedById.size) {
    console.warn(
      `⚠️ WARNING: Expected ${cleanedById.size} matched original docs, found ${keptDocs.length}. Aborting unless you verify you are on the right MongoDB database!`
    );
    await mongoose.disconnect();
    process.exit(1);
  }

  // Verify none of the duplicate docs are referenced in formulas or templates
  const extraIds = extraDocs.map((d) => d._id);
  const [refFormulas, refTemplates] = await Promise.all([
    extraIds.length
      ? formulasCol.countDocuments({ "phases.ingredients.ingredientId": { $in: extraIds } })
      : 0,
    extraIds.length
      ? templatesCol.countDocuments({
          $or: [
            { "phases.ingredients.ingredientId": { $in: extraIds } },
            { excludedIngredients: { $in: extraIds } },
          ],
        })
      : 0,
  ]);
  console.log(`References to duplicate IDs -> formulas: ${refFormulas}, templates: ${refTemplates}`);
  if (refFormulas > 0 || refTemplates > 0) {
    throw new Error("Aborting: Some duplicate IDs are referenced by formulas or templates!");
  }

  // Verify target categories exist
  const categories = await categoriesCol.find({}).toArray();
  const catNameById = new Map(categories.map((c) => [String(c._id), c.name]));
  for (const cid of TARGET_CATEGORY_IDS) {
    if (!catNameById.has(cid)) {
      throw new Error(`Target category ${cid} does not exist in ingredientcategories!`);
    }
    console.log(`Verified target category: ${cid} => ${catNameById.get(cid)}`);
  }

  // Compute exact category updates
  const bulkOps = [];
  const summaryByTarget = new Map();
  for (const doc of keptDocs) {
    const idStr = String(doc._id);
    const cleanItem = cleanedById.get(idStr);
    const targetCatId = String(cleanItem?.categoryId || "").trim();
    const currentCatId = String(doc.categoryId || "").trim();

    if (targetCatId && targetCatId.length === 24 && currentCatId !== targetCatId) {
      bulkOps.push({
        updateOne: {
          filter: { _id: doc._id },
          update: {
            $set: {
              categoryId: new mongoose.Types.ObjectId(targetCatId),
            },
          },
        },
      });
      const label = `${targetCatId} (${catNameById.get(targetCatId) || cleanItem.category})`;
      summaryByTarget.set(label, (summaryByTarget.get(label) || 0) + 1);
    }
  }

  console.log(`\nCategory updates to apply: ${bulkOps.length}`);
  for (const [label, count] of summaryByTarget.entries()) {
    console.log(`  -> ${label}: ${count}`);
  }

  if (!APPLY) {
    console.log("\nDry-run complete. Re-run with --apply to execute deletion & bulk update.");
    await mongoose.disconnect();
    return;
  }

  // 1. Delete duplicates
  if (extraIds.length > 0) {
    const delRes = await ingredientsCol.deleteMany({ _id: { $in: extraIds } });
    console.log(`\n✅ Deleted ${delRes.deletedCount} duplicate ingredient(s).`);
  }

  // 2. Bulk update categories
  if (bulkOps.length > 0) {
    const updRes = await ingredientsCol.bulkWrite(bulkOps, { ordered: false });
    console.log(`✅ Updated ${updRes.modifiedCount} ingredient categoryId(s).`);
  }

  const totalAfter = await ingredientsCol.countDocuments();
  console.log(`✅ Final total ingredients in DB: ${totalAfter}`);

  await mongoose.disconnect();
}

main().catch((err) => {
  console.error("❌ Error:", err);
  process.exit(1);
});
