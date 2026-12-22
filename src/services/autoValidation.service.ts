import { ingredientModel, IIngredient } from "../modules/DB/models/ingredient.model.js";
import { ingredientCategoryModel } from "../modules/DB/models/ingredientCategory.model.js";
import { formulaTemplateModel } from "../modules/DB/models/formulaTemplate.model.js";
import { globalRuleModel } from "../modules/DB/models/globalRule.model.js";
import { IValidationCheck } from "../modules/DB/models/mbr.model.js";
import { memoryCache } from "../utilites/cache/memoryCache.js";

function normalizeCatKey(str?: string): string {
  return String(str || "")
    .toLowerCase()
    .replace(/colour/g, "color")
    .replace(/solubiliser/g, "solubilizer")
    .replace(/stabilising/g, "stabilizing")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const EQUIVALENT_CATEGORY_GROUPS: string[][] = [
  ["chelating agent", "chelating agents"],
  ["gum polymer", "gum thickener", "gum rheology modifier"],
  ["essential oil fragrance", "fragrance flavour essential oil"],
  ["shimmery mica", "mica and colorants", "effects pigments", "instant colorant"],
  ["preservative", "preservatives"],
  ["water", "water and water alternatives"],
  ["hair styling agent", "styling polymer"],
  ["lipid base lip balm", "lip gloss stick base", "lipid stick base"],
];

function canonicalCategoryFamily(catName?: string): string {
  const n = normalizeCatKey(catName);
  if (!n) return "";
  for (const grp of EQUIVALENT_CATEGORY_GROUPS) {
    if (grp.includes(n)) return grp[0]!;
  }
  return n;
}

export function templateMatchesGlobalScope(
  template: { category?: string; formulaType?: string; templateName?: string; packageId?: any } | null,
  scopeCategory?: string
): boolean {
  if (!scopeCategory || scopeCategory === "ALL") return true;
  if (!template) return scopeCategory === "ALL";

  if (String(scopeCategory).startsWith("PACKAGE:")) {
    const targetPkgId = String(scopeCategory).slice("PACKAGE:".length).trim();
    const tplPkgId =
      typeof template.packageId === "object" && template.packageId
        ? String(template.packageId._id || template.packageId.id || "")
        : String(template.packageId || "");
    return Boolean(targetPkgId && tplPkgId && tplPkgId === targetPkgId);
  }

  const cat = String(template.category || "").toLowerCase().replace(/\s+/g, "");
  const ft = String(template.formulaType || "").toLowerCase();
  const tn = String(template.templateName || "").toLowerCase();
  const combined = `${cat} ${ft} ${tn}`;

  if (["skincare", "haircare", "organic", "makeup"].includes(scopeCategory.toLowerCase())) {
    const s = scopeCategory.toLowerCase();
    return cat.includes(s) || s.includes(cat);
  }

  const isEmulsionOrWO = /\b(w\/o|o\/w|cream|lotion|emulsion|foundation|oleogel)\b/i.test(combined);
  const isAnhydrous =
    !isEmulsionOrWO &&
    (/\b(balm|oily serum|ointment|powder makeup|lip makeup|lipstick|lipgloss|lip gloss|lip oil|stick|anhydrous)\b/i.test(
      combined
    ) ||
      (/\boil\b/i.test(ft) && !/\boil[- ]free\b/i.test(ft)));

  switch (scopeCategory) {
    case "CLINICAL_PEEL":
      return /\b(clinical|peel|peeling|resurfacing|aha|bha|pha|tca|jessner|acid\s+peel|exfoliat|post[- ]?procedure|derm)\b/i.test(
        combined
      );
    case "ANHYDROUS":
      return isAnhydrous;
    case "AQUEOUS_CLEAR":
      return (
        !isAnhydrous &&
        !isEmulsionOrWO &&
        !/\b(shampoo|face wash|body wash|foaming|scrub|syndet|soap)\b/i.test(combined) &&
        /\b(toner|mist|spray in|micellar|gel - oil free|acidic water-based gel|gel-like,\s*water based)\b/i.test(
          combined
        )
      );
    case "FOAMING_WASH":
      return (
        !/\b(anhydrous|solid syndet|soap bar|micellar|cleansing oil)\b/i.test(combined) &&
        /\b(shampoo|face wash|body wash|foaming|cleansing gel|cleanser)\b/i.test(combined)
      );
    case "EMULSION":
      return (
        !/\bspray in\b/i.test(combined) &&
        /\b(cream|lotion|emulsion|conditioner|mask|foundation)\b/i.test(combined)
      );
    case "WATER_CONTAINING":
      return !isAnhydrous && !/\b(melt & pour|soap bar|solid syndet|powder)\b/i.test(combined);
    default:
      return true;
  }
}

function detectHeatedPhaseLetters(methodSteps?: string[]): Set<string> {
  const heated = new Set<string>();
  for (const step of methodSteps || []) {
    const hasHighTemp = /(\b[5-9]\d|\b1\d\d)\s*[°⁰]?\s*c/i.test(step);
    const hasHeatVerb = /\b(heat|melt|warm)\b/i.test(step);
    if (!hasHighTemp || !hasHeatVerb) continue;

    let matchedAny = false;
    const phaseMatches = step.matchAll(/phase\s*([a-f])(?:\s*(?:\/|and|&|,)\s*(?:phase\s*)?([a-f]))?/gi);
    for (const m of phaseMatches) {
      if (m[1]) {
        heated.add(m[1].toUpperCase());
        matchedAny = true;
      }
      if (m[2]) {
        heated.add(m[2].toUpperCase());
        matchedAny = true;
      }
    }
    const slashMatches = step.matchAll(/\b([a-c])\s*\/\s*([a-c])\b/gi);
    for (const sm of slashMatches) {
      if (sm[1]) {
        heated.add(sm[1].toUpperCase());
        matchedAny = true;
      }
      if (sm[2]) {
        heated.add(sm[2].toUpperCase());
        matchedAny = true;
      }
    }
    if (!matchedAny) heated.add("A");
  }
  return heated;
}

interface PhaseInput {
  phaseName: string;
  ingredients: {
    ingredientId: any;
    targetPercentage: number;
  }[];
}

interface ValidationInput {
  targetpHMin?: number | undefined;
  targetpHMax?: number | undefined;
  phases: PhaseInput[];
}

export const validateFormula = async (
  input: ValidationInput,
  templateId?: string
): Promise<IValidationCheck[]> => {
  const checks: IValidationCheck[] = [];
  let checkCounter = 1;

  // ── 1. Total Percentage = 100% ─────────────────────────────────────────
  const totalPercentage = input.phases.reduce(
    (sum, phase) =>
      sum + phase.ingredients.reduce((s, ing) => s + (ing.targetPercentage || 0), 0),
    0
  );

  const roundedTotal = Math.round(totalPercentage * 100) / 100;

  if (roundedTotal === 100) {
    checks.push({
      id: `CHK-${checkCounter++}`,
      name: "Total formula equals 100%",
      status: "success",
      message: `Total formula percentage is ${roundedTotal}%.`,
    });
  } else if (roundedTotal < 100) {
    checks.push({
      id: `CHK-${checkCounter++}`,
      name: "Total formula equals 100%",
      status: "warning",
      message: `Formula is under target: ${roundedTotal}%. Missing ${(100 - roundedTotal).toFixed(2)}%.`,
    });
  } else {
    checks.push({
      id: `CHK-${checkCounter++}`,
      name: "Total formula equals 100%",
      status: "error",
      message: `Formula exceeds 100%: currently ${roundedTotal}%. Reduce by ${(roundedTotal - 100).toFixed(2)}%.`,
    });
  }

  // ── 2. Collect all ingredient IDs for a single DB query ────────────────
  const allIngredientIds = input.phases
    .flatMap((p) => p.ingredients.map((i) => i.ingredientId?.toString()))
    .filter(Boolean);

  const ingredientDocs = await ingredientModel.find({
    _id: { $in: allIngredientIds },
  });

  const ingredientMap = new Map<string, IIngredient>();
  for (const doc of ingredientDocs) {
    ingredientMap.set(doc._id.toString(), doc);
  }

  // ── 3. Per-ingredient concentration range check ────────────────────────
  let allInRange = true;

  for (const phase of input.phases) {
    for (const ing of phase.ingredients) {
      const doc = ingredientMap.get(ing.ingredientId?.toString());
      if (!doc) continue;

      const { minPercentage, maxPercentage } = doc.usageGuidelines;

      if (ing.targetPercentage > maxPercentage) {
        allInRange = false;
        checks.push({
          id: `CHK-${checkCounter++}`,
          name: `${doc.commercialName} exceeds max concentration`,
          status: "error",
          message: `${doc.commercialName} is at ${ing.targetPercentage}% but max allowed is ${maxPercentage}%.`,
        });
      } else if (ing.targetPercentage < minPercentage) {
        allInRange = false;
        checks.push({
          id: `CHK-${checkCounter++}`,
          name: `${doc.commercialName} below min concentration`,
          status: "warning",
          message: `${doc.commercialName} is at ${ing.targetPercentage}% but min recommended is ${minPercentage}%.`,
        });
      }
    }
  }

  if (allInRange) {
    checks.push({
      id: `CHK-${checkCounter++}`,
      name: "Recommended conc. range within specification",
      status: "success",
      message: "All ingredients are within their recommended concentration ranges.",
    });
  }

  const template = templateId
    ? await formulaTemplateModel.findById(templateId).lean()
    : null;

  const effPhMin = input.targetpHMin ?? template?.targetPhMin;
  const effPhMax = input.targetpHMax ?? template?.targetPhMax;

  // ── 4. pH Range compatibility check ────────────────────────────────────
  if (effPhMin != null && effPhMax != null) {
    const phWarnings: string[] = [];
    const phErrors: string[] = [];

    for (const phase of input.phases) {
      for (const ing of phase.ingredients) {
        const doc = ingredientMap.get(ing.ingredientId?.toString());
        if (!doc) continue;
        // Skip pH adjusters/neutralizers themselves (their concentrate pH is intentionally acidic/alkaline)
        if (doc.chemistry?.phRole) continue;

        const { pHMin, pHMax } = doc.usageGuidelines;
        if (pHMax < effPhMin || pHMin > effPhMax) {
          if (doc.chemistry?.dispersionMethod || doc.chemistry?.requiresNeutralization) {
            phErrors.push(
              `${doc.commercialName} requires pH ${pHMin}–${pHMax}, incompatible with target pH ${effPhMin}–${effPhMax}`
            );
          } else {
            phWarnings.push(doc.commercialName);
          }
        }
      }
    }

    for (const errMsg of phErrors) {
      checks.push({
        id: `CHK-${checkCounter++}`,
        name: "Polymer pH incompatibility",
        status: "error",
        message: `${errMsg}.`,
      });
    }

    if (phErrors.length === 0 && phWarnings.length === 0) {
      checks.push({
        id: `CHK-${checkCounter++}`,
        name: "pH range compatibility",
        status: "success",
        message: `All ingredients are compatible with the target pH range (${effPhMin}–${effPhMax}).`,
      });
    } else if (phWarnings.length > 0) {
      checks.push({
        id: `CHK-${checkCounter++}`,
        name: "pH range compatibility",
        status: "warning",
        message: `The following ingredients may not be stable at target pH (${effPhMin}–${effPhMax}): ${phWarnings.join(", ")}.`,
      });
    }
  }

  // ── 4b. Global Chemistry Rules Engine (Electrolytes, Charge, Neutralization, Exclusions) ─
  const excludedSet = new Set(
    (template?.excludedIngredients || []).map((id) => id.toString())
  );
  const selectedDocs: IIngredient[] = [];
  for (const phase of input.phases) {
    for (const ing of phase.ingredients) {
      const doc = ingredientMap.get(ing.ingredientId?.toString());
      if (doc && !selectedDocs.some((d) => d._id.equals(doc._id))) {
        selectedDocs.push(doc);
      }
    }
  }

  for (const doc of selectedDocs) {
    if (excludedSet.has(doc._id.toString())) {
      checks.push({
        id: `CHK-${checkCounter++}`,
        name: "Excluded ingredient for template",
        status: "error",
        message: `${doc.commercialName} is excluded from this template due to chemical incompatibility.`,
      });
    } else if (template?.hasElectrolytes && doc.chemistry?.electrolyteSensitive) {
      checks.push({
        id: `CHK-${checkCounter++}`,
        name: "Electrolyte sensitivity violation",
        status: "error",
        message: `${doc.commercialName} is electrolyte-sensitive and loses viscosity in this electrolyte-containing formula.`,
      });
    }
  }

  let allCategories = memoryCache.get<any[]>("categories:validationMap");
  if (!allCategories) {
    allCategories = await ingredientCategoryModel.find({}).select("_id name code").lean();
    memoryCache.set("categories:validationMap", allCategories, 5 * 60 * 1000);
  }
  const catNameById = new Map<string, string>();
  for (const c of allCategories) {
    catNameById.set(String(c._id), c.name || "");
  }

  const isExemptConditioningPolymer = (d: IIngredient) => {
    if (d.chemistry?.conditioningPolymer) return true;
    const cName = catNameById.get(String(d.categoryId)) || "";
    return (
      /polyquaternium|guar hydroxypropyl/i.test(d.commercialName || "") ||
      /polyquaternium/i.test(cName)
    );
  };
  const isMildSlurryGum = (d: IIngredient) =>
    d.chemistry?.dispersionMethod === "humectant_slurry" &&
    !d.chemistry?.heatSensitive &&
    !d.chemistry?.requiresNeutralization;

  const cationicSelected = selectedDocs.filter(
    (d) => d.chemistry?.charge === "cationic" && !isExemptConditioningPolymer(d)
  );
  const anionicSelected = selectedDocs.filter((d) => d.chemistry?.charge === "anionic");
  if (cationicSelected.length > 0 && anionicSelected.length > 0) {
    const strongAnionics = anionicSelected.filter((d) => !isMildSlurryGum(d));
    const mildAnionics = anionicSelected.filter((d) => isMildSlurryGum(d));
    const catNames = cationicSelected.map((d) => d.commercialName).join(", ");

    if (strongAnionics.length > 0) {
      const anNames = strongAnionics.map((d) => d.commercialName).join(", ");
      checks.push({
        id: `CHK-${checkCounter++}`,
        name: "Ionic charge incompatibility",
        status: "error",
        message: `Cationic (${catNames}) cannot be combined with anionic (${anNames}) due to charge complexation/precipitation.`,
      });
    } else if (mildAnionics.length > 0) {
      const mildNames = mildAnionics.map((d) => d.commercialName).join(", ");
      checks.push({
        id: `CHK-${checkCounter++}`,
        name: "Ionic charge advisory",
        status: "warning",
        message: `Advisory: ${mildNames} is mildly anionic with cationic (${catNames}); verify emulsion stability or prefer non-ionic/cationic gums (HEC, Guar HPTC).`,
      });
    }
  }

  // Heat-sensitive advisory warning (only when placed in a phase heated > 45°C; never blocks save)
  const heatedLetters = detectHeatedPhaseLetters(template?.methodSteps);
  if (heatedLetters.size > 0) {
    for (const [pIdx, phase] of input.phases.entries()) {
      const pLetter =
        phase.phaseName.match(/phase\s*([a-f])/i)?.[1]?.toUpperCase() ||
        String.fromCharCode(65 + pIdx);
      if (!heatedLetters.has(pLetter)) continue;
      for (const ing of phase.ingredients) {
        const doc = ingredientMap.get(ing.ingredientId?.toString());
        if (doc?.chemistry?.heatSensitive) {
          checks.push({
            id: `CHK-${checkCounter++}`,
            name: "Heat-sensitive ingredient advisory",
            status: "warning",
            message: `Advisory: ${doc.commercialName} is heat-sensitive and placed in heated Phase ${pLetter} (>45°C). Prefer adding during cool-down (<40°C) unless thermally verified.`,
          });
        }
      }
    }
  }

  const needsNeutralization = selectedDocs.filter(
    (d) => d.chemistry?.requiresNeutralization === true
  );
  if (needsNeutralization.length > 0) {
    const hasBaseNeutralizer = selectedDocs.some((d) => d.chemistry?.phRole === "base");
    if (!hasBaseNeutralizer) {
      const polyNames = needsNeutralization.map((d) => d.commercialName).join(", ");
      checks.push({
        id: `CHK-${checkCounter++}`,
        name: "Missing required Neutralizer",
        status: "error",
        message: `${polyNames} requires an alkaline Neutralizer (e.g., Sodium Hydroxide 10% Solution, TEA, or L-Arginine) to form a gel.`,
      });
    }
  }

  // ── 5. Solubility compatibility (Water vs Oil phase) ───────────────────
  const solubilityIssues: string[] = [];

  for (const phase of input.phases) {
    const phaseNameLower = phase.phaseName.toLowerCase();

    for (const ing of phase.ingredients) {
      const doc = ingredientMap.get(ing.ingredientId?.toString());
      if (!doc) continue;

      const solubility = doc.usageGuidelines.solubility;

      if (phaseNameLower.includes("water") && solubility === "Oil Soluble") {
        solubilityIssues.push(
          `${doc.commercialName} (Oil Soluble) in ${phase.phaseName}`
        );
      } else if (
        phaseNameLower.includes("oil") &&
        solubility === "Water Soluble"
      ) {
        solubilityIssues.push(
          `${doc.commercialName} (Water Soluble) in ${phase.phaseName}`
        );
      }
    }
  }

  if (solubilityIssues.length === 0) {
    checks.push({
      id: `CHK-${checkCounter++}`,
      name: "Solubility compatibility",
      status: "success",
      message: "All ingredients are in compatible phases based on solubility.",
    });
  } else {
    for (const issue of solubilityIssues) {
      checks.push({
        id: `CHK-${checkCounter++}`,
        name: "Solubility incompatibility",
        status: "error",
        message: `Incompatible placement: ${issue}.`,
      });
    }
  }

  // ── 6. Advanced Template Constraints (Category items, Category Percentages) ─
  if (templateId) {
    if (template) {
      for (const phase of input.phases) {
        const templatePhase = template.phases.find((p) => p.phaseName === phase.phaseName);
        if (!templatePhase) continue;

        const nonAdjusterIngredients = phase.ingredients.filter((i) => {
          const doc = ingredientMap.get(i.ingredientId?.toString());
          return !doc?.chemistry?.phRole;
        });

        // Phase Level Min/Max Percentage Check
        const phaseTotalPercentage = phase.ingredients.reduce((sum, i) => sum + (i.targetPercentage || 0), 0);
        if (templatePhase.minPercentage !== undefined && phaseTotalPercentage < templatePhase.minPercentage) {
          checks.push({
            id: `CHK-${checkCounter++}`,
            name: `${phase.phaseName} total below minimum`,
            status: "error",
            message: `Total percentage for ${phase.phaseName} is ${phaseTotalPercentage}%, but minimum required is ${templatePhase.minPercentage}%.`,
          });
        }
        if (templatePhase.maxPercentage !== undefined && nonAdjusterIngredients.reduce((s, i) => s + (i.targetPercentage || 0), 0) > templatePhase.maxPercentage) {
          checks.push({
            id: `CHK-${checkCounter++}`,
            name: `${phase.phaseName} total exceeds maximum`,
            status: "error",
            message: `Total percentage for ${phase.phaseName} is ${phaseTotalPercentage}%, but maximum allowed is ${templatePhase.maxPercentage}%.`,
          });
        }

        // Phase Level Min/Max Items Count Check (exclude conditional pH Neutralizers from maxItems overflow)
        const phaseItemsCount = phase.ingredients.length;
        if (templatePhase.minItems !== undefined && phaseItemsCount < templatePhase.minItems) {
          checks.push({
            id: `CHK-${checkCounter++}`,
            name: `${phase.phaseName} items count below minimum`,
            status: "error",
            message: `Please select at least ${templatePhase.minItems} ingredients for ${phase.phaseName}.`,
          });
        }
        if (templatePhase.maxItems !== undefined && nonAdjusterIngredients.length > templatePhase.maxItems) {
          checks.push({
            id: `CHK-${checkCounter++}`,
            name: `${phase.phaseName} items count exceeds maximum`,
            status: "error",
            message: `You can select a maximum of ${templatePhase.maxItems} ingredients for ${phase.phaseName}.`,
          });
        }

        // Template Custom Ingredients Check (if specified by Admin)
        if (templatePhase.ingredients && templatePhase.ingredients.length > 0) {
          const userIngMap = new Map(phase.ingredients.map(i => [i.ingredientId.toString(), i]));

          for (const tplIng of templatePhase.ingredients) {
            const ingIdStr = tplIng.ingredientId.toString();
            const userIng = userIngMap.get(ingIdStr);
            const doc = ingredientMap.get(ingIdStr);
            const ingName = doc?.commercialName || "Ingredient";

            if (tplIng.isRequired && !userIng) {
              checks.push({
                id: `CHK-${checkCounter++}`,
                name: `Missing required ingredient`,
                status: "error",
                message: `Required ingredient ${ingName} is missing in ${phase.phaseName}.`,
              });
            }

            if (userIng) {
              if (tplIng.minPercentage !== undefined && userIng.targetPercentage < tplIng.minPercentage) {
                checks.push({
                  id: `CHK-${checkCounter++}`,
                  name: `${ingName} below template limit`,
                  status: "error",
                  message: `${ingName} is at ${userIng.targetPercentage}% but template requires at least ${tplIng.minPercentage}%.`,
                });
              }
              if (tplIng.maxPercentage !== undefined && userIng.targetPercentage > tplIng.maxPercentage) {
                checks.push({
                  id: `CHK-${checkCounter++}`,
                  name: `${ingName} exceeds template limit`,
                  status: "error",
                  message: `${ingName} is at ${userIng.targetPercentage}% but template allows maximum ${tplIng.maxPercentage}%.`,
                });
              }
            }
          }
        }

        if (templatePhase.allowedCategories && templatePhase.allowedCategories.length > 0) {
           // Group user's ingredients by their categoryId
           const ingredientsByCategory = new Map<string, typeof phase.ingredients>();
           for (const ing of phase.ingredients) {
             const doc = ingredientMap.get(ing.ingredientId?.toString());
             if (!doc) continue;
             const catId = doc.categoryId.toString();
             if (!ingredientsByCategory.has(catId)) {
               ingredientsByCategory.set(catId, []);
             }
             ingredientsByCategory.get(catId)!.push(ing);
           }

           for (const allowedCat of templatePhase.allowedCategories) {
             const catId = allowedCat.categoryId.toString();
             const catIngredients = ingredientsByCategory.get(catId) || [];
             const catCount = catIngredients.length;

             // Check min/max items per category
             if (allowedCat.minItems !== undefined && catCount < allowedCat.minItems) {
               checks.push({
                 id: `CHK-${checkCounter++}`,
                 name: `${phase.phaseName} category items count`,
                 status: "error",
                 message: `Please select at least ${allowedCat.minItems} ingredient(s) from category in ${phase.phaseName}.`,
               });
             }
             if (allowedCat.maxItems !== undefined && catCount > allowedCat.maxItems) {
               checks.push({
                 id: `CHK-${checkCounter++}`,
                 name: `${phase.phaseName} category items count`,
                 status: "error",
                 message: `You can select a maximum of ${allowedCat.maxItems} ingredient(s) from category in ${phase.phaseName}.`,
               });
             }

             // Check category total percentage
             const totalCategoryPercentage = catIngredients.reduce((sum, i) => sum + (i.targetPercentage || 0), 0);
             if (allowedCat.minPercentage !== undefined && totalCategoryPercentage < allowedCat.minPercentage) {
               checks.push({
                 id: `CHK-${checkCounter++}`,
                 name: `Category total percentage below minimum`,
                 status: "error",
                 message: `Total percentage for category in ${phase.phaseName} is ${totalCategoryPercentage}%, but minimum required is ${allowedCat.minPercentage}%.`,
               });
             }
             if (allowedCat.maxPercentage !== undefined && totalCategoryPercentage > allowedCat.maxPercentage) {
               checks.push({
                 id: `CHK-${checkCounter++}`,
                 name: `Category total percentage exceeds maximum`,
                 status: "error",
                 message: `Total percentage for category in ${phase.phaseName} is ${totalCategoryPercentage}%, but maximum allowed is ${allowedCat.maxPercentage}%.`,
               });
             }

             // Check percentage per item
             for (const ing of catIngredients) {
               const doc = ingredientMap.get(ing.ingredientId?.toString());
               if (!doc) continue;

               if (allowedCat.minPercentagePerItem !== undefined && ing.targetPercentage < allowedCat.minPercentagePerItem) {
                 checks.push({
                   id: `CHK-${checkCounter++}`,
                   name: `${doc.commercialName} below template minimum`,
                   status: "error",
                   message: `${doc.commercialName} is at ${ing.targetPercentage}% but template requires at least ${allowedCat.minPercentagePerItem}%.`,
                 });
               }
               if (allowedCat.maxPercentagePerItem !== undefined && ing.targetPercentage > allowedCat.maxPercentagePerItem) {
                 checks.push({
                   id: `CHK-${checkCounter++}`,
                   name: `${doc.commercialName} exceeds template maximum`,
                   status: "error",
                   message: `${doc.commercialName} is at ${ing.targetPercentage}% but template allows maximum ${allowedCat.maxPercentagePerItem}%.`,
                 });
               }
             }
           }

           // Check for unauthorized categories (exempt conditional pH adjusters/neutralizers)
           for (const ing of phase.ingredients) {
             const doc = ingredientMap.get(ing.ingredientId?.toString());
             if (!doc) continue;
             if (doc.chemistry?.phRole) continue;
             const allowedCat = templatePhase.allowedCategories.find(c => c.categoryId.toString() === doc.categoryId.toString());
             if (!allowedCat) {
               checks.push({
                 id: `CHK-${checkCounter++}`,
                 name: "Unauthorized Category",
                 status: "error",
                 message: `Ingredient ${doc.commercialName} is not allowed in ${phase.phaseName}.`,
               });
             }
           }
        }
      }
    }
  }

  // ── 7. Global + Template Compatibility Rules Engine ───────────────────────────
  let activeGlobalRules = memoryCache.get<any[]>("globalRules:rawActive");
  if (!activeGlobalRules) {
    activeGlobalRules = await globalRuleModel.find({ activeStatus: true }).lean();
    memoryCache.set("globalRules:rawActive", activeGlobalRules, 60 * 1000);
  }

  const matchingGlobalRules = (activeGlobalRules || []).filter((gr) =>
    templateMatchesGlobalScope(template as any, gr.scopeCategory)
  );

  const combinedRules: any[] = [
    ...matchingGlobalRules.map((r) => ({ ...r, _isGlobal: true })),
    ...((template?.compatibilityRules || []).map((r) => ({ ...r, _isGlobal: false }))),
  ];

  if (combinedRules.length > 0) {
    const usedCategoryIds = new Set<string>();
    const usedCategoryFamilies = new Set<string>();
    const categoryPhaseMap = new Map<string, Set<string>>();
    const familyPhaseMap = new Map<string, Set<string>>();

    for (const phase of input.phases) {
      for (const ing of phase.ingredients) {
        const doc = ingredientMap.get(ing.ingredientId?.toString());
        if (doc && doc.categoryId) {
          const catId = doc.categoryId.toString();
          const fam = canonicalCategoryFamily(catNameById.get(catId));
          usedCategoryIds.add(catId);
          if (fam) usedCategoryFamilies.add(fam);

          if (!categoryPhaseMap.has(catId)) categoryPhaseMap.set(catId, new Set());
          categoryPhaseMap.get(catId)!.add(phase.phaseName);

          if (fam) {
            if (!familyPhaseMap.has(fam)) familyPhaseMap.set(fam, new Set());
            familyPhaseMap.get(fam)!.add(phase.phaseName);
          }
        }
      }
    }

    const hasCategoryOrEquivalent = (rawCat: any): boolean => {
      const id = (rawCat?._id || rawCat)?.toString();
      if (!id) return false;
      if (usedCategoryIds.has(id)) return true;
      const fam = canonicalCategoryFamily(catNameById.get(id));
      return Boolean(fam && usedCategoryFamilies.has(fam));
    };

    const lastPhaseName =
      template?.phases?.[template.phases.length - 1]?.phaseName ||
      input.phases[input.phases.length - 1]?.phaseName ||
      "";

    let allRulesPassed = true;
    const seenMessages = new Set<string>();

    for (const rule of combinedRules) {
      const condRaw = rule.conditionCategory?._id || rule.conditionCategory;
      if (!condRaw) continue;
      if (!hasCategoryOrEquivalent(condRaw)) continue;

      const conditionCatId = condRaw.toString();
      const condFam = canonicalCategoryFamily(catNameById.get(conditionCatId));
      const label = rule._isGlobal ? "Global Rule Violation" : "Template Rule Violation";

      switch (rule.ruleType) {
        case "REQUIRE_CATEGORY": {
          const reqRaw = rule.requiredCategory?._id || rule.requiredCategory;
          if (!reqRaw) break;
          const altRaw =
            rule.alternativeRequiredCategory?._id || rule.alternativeRequiredCategory;
          const satisfied =
            hasCategoryOrEquivalent(reqRaw) ||
            (altRaw ? hasCategoryOrEquivalent(altRaw) : false);
          if (!satisfied && !seenMessages.has(rule.errorMessage)) {
            seenMessages.add(rule.errorMessage);
            allRulesPassed = false;
            checks.push({
              id: `CHK-${checkCounter++}`,
              name: label,
              status: rule.severity || "error",
              message: rule.errorMessage,
            });
          }
          break;
        }

        case "RESTRICT_COMBINATION": {
          const restRaw = rule.restrictedCategory?._id || rule.restrictedCategory;
          if (!restRaw) break;
          if (hasCategoryOrEquivalent(restRaw) && !seenMessages.has(rule.errorMessage)) {
            seenMessages.add(rule.errorMessage);
            allRulesPassed = false;
            checks.push({
              id: `CHK-${checkCounter++}`,
              name: label,
              status: rule.severity || "error",
              message: rule.errorMessage,
            });
          }
          break;
        }

        case "REQUIRE_PHASE": {
          if (!rule.requiredPhaseName) break;
          const phasesWithCategory =
            categoryPhaseMap.get(conditionCatId) ||
            (condFam ? familyPhaseMap.get(condFam) : undefined);
          const effectiveReq =
            rule.requiredPhaseName === "LAST_PHASE" && lastPhaseName
              ? lastPhaseName
              : rule.requiredPhaseName;
          const reqLower = effectiveReq.trim().toLowerCase();
          const reqLetter = reqLower.match(/phase\s*([a-z])/i)?.[1];
          const matchesRequiredPhase = (phaseName: string) => {
            const pLower = phaseName.trim().toLowerCase();
            if (pLower === reqLower || pLower.startsWith(reqLower)) return true;
            const pLetter = pLower.match(/phase\s*([a-z])/i)?.[1];
            return Boolean(reqLetter && pLetter && reqLetter === pLetter);
          };
          const isOnlyInCorrectPhase =
            Boolean(phasesWithCategory && phasesWithCategory.size > 0) &&
            [...phasesWithCategory!].every(matchesRequiredPhase);
          if (!isOnlyInCorrectPhase && !seenMessages.has(rule.errorMessage)) {
            seenMessages.add(rule.errorMessage);
            allRulesPassed = false;
            checks.push({
              id: `CHK-${checkCounter++}`,
              name: label,
              status: rule.severity || "error",
              message: rule.errorMessage,
            });
          }
          break;
        }
      }
    }

    if (allRulesPassed) {
      checks.push({
        id: `CHK-${checkCounter++}`,
        name: "Compatibility rules",
        status: "success",
        message: "All global and template compatibility rules passed.",
      });
    }
  }

  return checks;
};

