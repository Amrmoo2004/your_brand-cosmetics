import { ingredientModel, IIngredient } from "../modules/DB/models/ingredient.model.js";
import { formulaTemplateModel } from "../modules/DB/models/formulaTemplate.model.js";
import { globalRuleModel } from "../modules/DB/models/globalRule.model.js";
import { IValidationCheck } from "../modules/DB/models/mbr.model.js";
import { memoryCache } from "../utilites/cache/memoryCache.js";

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

  const cationicSelected = selectedDocs.filter((d) => d.chemistry?.charge === "cationic");
  const anionicSelected = selectedDocs.filter((d) => d.chemistry?.charge === "anionic");
  if (cationicSelected.length > 0 && anionicSelected.length > 0) {
    const catNames = cationicSelected.map((d) => d.commercialName).join(", ");
    const anNames = anionicSelected.map((d) => d.commercialName).join(", ");
    checks.push({
      id: `CHK-${checkCounter++}`,
      name: "Ionic charge incompatibility",
      status: "error",
      message: `Cationic (${catNames}) cannot be combined with anionic (${anNames}) due to charge complexation/precipitation.`,
    });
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

  const tplCatNorm = String(template?.category || "").toLowerCase().replace(/\s+/g, "");
  const matchingGlobalRules = (activeGlobalRules || []).filter((gr) => {
    if (!gr.scopeCategory || gr.scopeCategory === "ALL") return true;
    if (!tplCatNorm) return true;
    const scopeNorm = String(gr.scopeCategory).toLowerCase().replace(/\s+/g, "");
    return tplCatNorm.includes(scopeNorm) || scopeNorm.includes(tplCatNorm);
  });

  const combinedRules: any[] = [
    ...matchingGlobalRules.map((r) => ({ ...r, _isGlobal: true })),
    ...((template?.compatibilityRules || []).map((r) => ({ ...r, _isGlobal: false }))),
  ];

  if (combinedRules.length > 0) {
    const usedCategoryIds = new Set<string>();
    const categoryPhaseMap = new Map<string, Set<string>>();

    for (const phase of input.phases) {
      for (const ing of phase.ingredients) {
        const doc = ingredientMap.get(ing.ingredientId?.toString());
        if (doc && doc.categoryId) {
          const catId = doc.categoryId.toString();
          usedCategoryIds.add(catId);

          if (!categoryPhaseMap.has(catId)) {
            categoryPhaseMap.set(catId, new Set());
          }
          categoryPhaseMap.get(catId)!.add(phase.phaseName);
        }
      }
    }

    let allRulesPassed = true;
    const seenMessages = new Set<string>();

    for (const rule of combinedRules) {
      const condRaw = rule.conditionCategory?._id || rule.conditionCategory;
      if (!condRaw) continue;
      const conditionCatId = condRaw.toString();
      if (!usedCategoryIds.has(conditionCatId)) continue;

      const label = rule._isGlobal ? "Global Rule Violation" : "Template Rule Violation";

      switch (rule.ruleType) {
        case "REQUIRE_CATEGORY": {
          const reqRaw = rule.requiredCategory?._id || rule.requiredCategory;
          if (!reqRaw) break;
          if (!usedCategoryIds.has(reqRaw.toString()) && !seenMessages.has(rule.errorMessage)) {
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
          if (usedCategoryIds.has(restRaw.toString()) && !seenMessages.has(rule.errorMessage)) {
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
          const phasesWithCategory = categoryPhaseMap.get(conditionCatId);
          const reqLower = rule.requiredPhaseName.trim().toLowerCase();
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

