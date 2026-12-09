import type { Solubility } from "./modules/DB/models/ingredient.model.js";

export interface SeedIngredientInput {
  commercialName: string;
  inciName: string;
  categoryCode: string;
  supplier: string;
  brand: string;
  internalCode: string;
  primaryFunction: string;
  technicalDescription: string;
  keyBenefits: string[];
  isPrimarySolvent: boolean;
  usageGuidelines: {
    minPercentage: number;
    maxPercentage: number;
    defaultPercentage: number;
    pHMin: number;
    pHMax: number;
    tempStabilityValue: number;
    solubility: Solubility;
  };
}

export const seedIngredients: SeedIngredientInput[] = [
  // ==================== 1. WATER PHASE / SOLVENTS & HUMECTANTS ====================
  {
    commercialName: "Purified Water (Deionized)",
    inciName: "Aqua",
    categoryCode: "WP",
    supplier: "In-House RO System",
    brand: "LabGrade",
    internalCode: "ING-00001",
    primaryFunction: "Primary Solvent",
    technicalDescription:
      "Deionized, purified cosmetic-grade water. Clear, colorless liquid serving as the primary base for aqueous formulations.",
    keyBenefits: ["Base Solvent", "Hydration Carrier"],
    isPrimarySolvent: true,
    usageGuidelines: {
      minPercentage: 20.0,
      maxPercentage: 98.0,
      defaultPercentage: 70.0,
      pHMin: 5.0,
      pHMax: 7.5,
      tempStabilityValue: 100,
      solubility: "Water Soluble",
    },
  },
  {
    commercialName: "Vegetable Glycerin USP",
    inciName: "Glycerin",
    categoryCode: "WP",
    supplier: "BASF",
    brand: "Pricerine®",
    internalCode: "ING-00002",
    primaryFunction: "Humectant",
    technicalDescription:
      "Clear, viscous, plant-derived hygroscopic liquid that draws moisture into the stratum corneum.",
    keyBenefits: ["Deep Hydration", "Barrier Support", "Softening"],
    isPrimarySolvent: false,
    usageGuidelines: {
      minPercentage: 1.0,
      maxPercentage: 10.0,
      defaultPercentage: 5.0,
      pHMin: 3.0,
      pHMax: 9.0,
      tempStabilityValue: 90,
      solubility: "Water Soluble",
    },
  },
  {
    commercialName: "Zemea® Propanediol",
    inciName: "Propanediol",
    categoryCode: "WP",
    supplier: "CovationBio",
    brand: "Zemea®",
    internalCode: "ING-00003",
    primaryFunction: "Solvent & Preservative Booster",
    technicalDescription:
      "100% bio-based glycol derived from corn sugar. Lightweight, non-tacky alternative to propylene glycol.",
    keyBenefits: [
      "Skin Penetration Enhancer",
      "Preservative Boosting",
      "Lightweight Feel",
    ],
    isPrimarySolvent: false,
    usageGuidelines: {
      minPercentage: 1.0,
      maxPercentage: 15.0,
      defaultPercentage: 5.0,
      pHMin: 3.0,
      pHMax: 9.0,
      tempStabilityValue: 85,
      solubility: "Water Soluble",
    },
  },
  {
    commercialName: "Xanthan Gum Clear",
    inciName: "Xanthan Gum",
    categoryCode: "WP",
    supplier: "CP Kelco",
    brand: "Keltrol® CG-T",
    internalCode: "ING-00004",
    primaryFunction: "Rheology Modifier / Thickener",
    technicalDescription:
      "High-molecular-weight polysaccharide produced by fermentation. Forms clear, shear-thinning aqueous gels.",
    keyBenefits: [
      "Viscosity Control",
      "Emulsion Stabilizer",
      "Natural Origin",
    ],
    isPrimarySolvent: false,
    usageGuidelines: {
      minPercentage: 0.1,
      maxPercentage: 1.0,
      defaultPercentage: 0.4,
      pHMin: 3.5,
      pHMax: 9.0,
      tempStabilityValue: 85,
      solubility: "Water Soluble",
    },
  },

  // ==================== 2. OIL PHASE / EMOLLIENTS ====================
  {
    commercialName: "Phytosqualane Gold",
    inciName: "Squalane",
    categoryCode: "OP",
    supplier: "Sophim",
    brand: "Phytosqualan®",
    internalCode: "ING-00005",
    primaryFunction: "Biomimetic Emollient",
    technicalDescription:
      "Clear, odorless, olive-derived hydrocarbon oil. Highly stable against oxidation with a silky, non-greasy finish.",
    keyBenefits: ["Barrier Repair", "Non-Comedogenic", "Silky Finish"],
    isPrimarySolvent: false,
    usageGuidelines: {
      minPercentage: 1.0,
      maxPercentage: 20.0,
      defaultPercentage: 5.0,
      pHMin: 3.0,
      pHMax: 9.0,
      tempStabilityValue: 90,
      solubility: "Oil Soluble",
    },
  },
  {
    commercialName: "MCT Oil (CCT)",
    inciName: "Caprylic/Capric Triglyceride",
    categoryCode: "OP",
    supplier: "BASF",
    brand: "Myritol® 318",
    internalCode: "ING-00006",
    primaryFunction: "Light Emollient",
    technicalDescription:
      "Medium-chain triglycerides derived from coconut oil and glycerin. Fast-spreading, lightweight ester.",
    keyBenefits: [
      "Fast Absorption",
      "Non-Greasy",
      "Solvent for Lipophilic Actives",
    ],
    isPrimarySolvent: false,
    usageGuidelines: {
      minPercentage: 2.0,
      maxPercentage: 25.0,
      defaultPercentage: 8.0,
      pHMin: 3.0,
      pHMax: 9.0,
      tempStabilityValue: 90,
      solubility: "Oil Soluble",
    },
  },
  {
    commercialName: "Refined Shea Butter",
    inciName: "Butyrospermum Parkii (Shea) Butter",
    categoryCode: "OP",
    supplier: "AAK",
    brand: "Lipex® Shea",
    internalCode: "ING-00007",
    primaryFunction: "Rich Emollient & Occlusive",
    technicalDescription:
      "Solid vegetable fat rich in stearic and oleic acids. Melts at skin temperature to provide deep nourishment.",
    keyBenefits: ["Intense Moisturizing", "Soothing", "Rich Texture"],
    isPrimarySolvent: false,
    usageGuidelines: {
      minPercentage: 1.0,
      maxPercentage: 15.0,
      defaultPercentage: 3.0,
      pHMin: 4.0,
      pHMax: 8.5,
      tempStabilityValue: 80,
      solubility: "Oil Soluble",
    },
  },
  {
    commercialName: "Golden Jojoba Oil",
    inciName: "Simmondsia Chinensis (Jojoba) Seed Oil",
    categoryCode: "OP",
    supplier: "Desert Whale",
    brand: "Jojoba Esters",
    internalCode: "ING-00008",
    primaryFunction: "Liquid Wax Ester Emollient",
    technicalDescription:
      "Cold-pressed liquid wax ester closely resembling human sebum. High oxidative stability.",
    keyBenefits: ["Sebum Balancing", "Moisturizing", "Antioxidant"],
    isPrimarySolvent: false,
    usageGuidelines: {
      minPercentage: 1.0,
      maxPercentage: 20.0,
      defaultPercentage: 4.0,
      pHMin: 3.5,
      pHMax: 8.5,
      tempStabilityValue: 85,
      solubility: "Oil Soluble",
    },
  },

  // ==================== 3. EMULSIFIERS ====================
  {
    commercialName: "Olivem® 1000",
    inciName: "Cetearyl Olivate, Sorbitan Olivate",
    categoryCode: "EM",
    supplier: "Hallstar",
    brand: "Olivem®",
    internalCode: "ING-00009",
    primaryFunction: "O/W Self-Emulsifier",
    technicalDescription:
      "PEG-free, olive-derived non-ionic emulsifier that forms liquid crystal structures mimicking skin lipids.",
    keyBenefits: ["Biomimetic Emulsion", "PEG-Free", "Smooth Skin Feel"],
    isPrimarySolvent: false,
    usageGuidelines: {
      minPercentage: 2.0,
      maxPercentage: 8.0,
      defaultPercentage: 5.0,
      pHMin: 3.0,
      pHMax: 12.0,
      tempStabilityValue: 85,
      solubility: "Oil Soluble",
    },
  },
  {
    commercialName: "Arlacel™ 165",
    inciName: "Glyceryl Stearate, PEG-100 Stearate",
    categoryCode: "EM",
    supplier: "Croda",
    brand: "Arlacel™",
    internalCode: "ING-00010",
    primaryFunction: "High-HLB O/W Emulsifier",
    technicalDescription:
      "Versatile non-ionic emulsifier flakes suitable for lotions and creams across a wide pH range.",
    keyBenefits: ["High Stability", "Electrolyte Tolerant", "Cost-Effective"],
    isPrimarySolvent: false,
    usageGuidelines: {
      minPercentage: 2.0,
      maxPercentage: 6.0,
      defaultPercentage: 4.0,
      pHMin: 3.5,
      pHMax: 9.0,
      tempStabilityValue: 85,
      solubility: "Oil Soluble",
    },
  },
  {
    commercialName: "Cetyl Alcohol",
    inciName: "Cetyl Alcohol",
    categoryCode: "EM",
    supplier: "BASF",
    brand: "Lanette® 16",
    internalCode: "ING-00011",
    primaryFunction: "Co-Emulsifier & Thickener",
    technicalDescription:
      "White waxy fatty alcohol pellets used to build viscosity and stabilize O/W emulsions.",
    keyBenefits: ["Viscosity Builder", "Emulsion Stabilizer", "Velvety Feel"],
    isPrimarySolvent: false,
    usageGuidelines: {
      minPercentage: 1.0,
      maxPercentage: 5.0,
      defaultPercentage: 2.0,
      pHMin: 3.0,
      pHMax: 10.0,
      tempStabilityValue: 85,
      solubility: "Oil Soluble",
    },
  },

  // ==================== 4. ACTIVE PHASE (ACTIVES) ====================
  {
    commercialName: "Vitamin C (Ethyl Ascorbic)",
    inciName: "3-O-Ethyl Ascorbic Acid",
    categoryCode: "AP",
    supplier: "Corum",
    brand: "Et-VC™",
    internalCode: "ING-00012",
    primaryFunction: "Brightening & Antioxidant",
    technicalDescription:
      "Stable, etherified derivative of L-Ascorbic Acid. White crystalline powder soluble in water without rapid oxidation.",
    keyBenefits: ["Brightening", "Collagen Synthesis", "Anti-aging"],
    isPrimarySolvent: false,
    usageGuidelines: {
      minPercentage: 1.0,
      maxPercentage: 15.0,
      defaultPercentage: 10.0,
      pHMin: 4.0,
      pHMax: 5.5,
      tempStabilityValue: 45,
      solubility: "Water Soluble",
    },
  },
  {
    commercialName: "Niacinamide PC",
    inciName: "Niacinamide",
    categoryCode: "AP",
    supplier: "DSM",
    brand: "Niacinamide PC",
    internalCode: "ING-00013",
    primaryFunction: "Sebum Control & Barrier Repair",
    technicalDescription:
      "Low-nicotinic acid grade Vitamin B3 white crystalline powder. Multi-functional active for all skin types.",
    keyBenefits: ["Pore Minimizing", "Brightening", "Barrier Repair"],
    isPrimarySolvent: false,
    usageGuidelines: {
      minPercentage: 1.0,
      maxPercentage: 10.0,
      defaultPercentage: 5.0,
      pHMin: 5.0,
      pHMax: 7.0,
      tempStabilityValue: 60,
      solubility: "Water Soluble",
    },
  },
  {
    commercialName: "Hyaluronic Acid 1% Solution",
    inciName: "Aqua, Sodium Hyaluronate",
    categoryCode: "AP",
    supplier: "Givaudan",
    brand: "Cristalhyal®",
    internalCode: "ING-00014",
    primaryFunction: "Deep Hydration & Plumping",
    technicalDescription:
      "Pre-hydrated 1% aqueous stock solution of medium molecular weight sodium hyaluronate.",
    keyBenefits: ["Intense Hydration", "Plumping", "Fine Line Reduction"],
    isPrimarySolvent: false,
    usageGuidelines: {
      minPercentage: 5.0,
      maxPercentage: 60.0,
      defaultPercentage: 20.0,
      pHMin: 4.5,
      pHMax: 7.5,
      tempStabilityValue: 50,
      solubility: "Water Soluble",
    },
  },
  {
    commercialName: "D-Panthenol (Pro-Vitamin B5)",
    inciName: "Panthenol",
    categoryCode: "AP",
    supplier: "BASF",
    brand: "D-Panthenol 75 W",
    internalCode: "ING-00015",
    primaryFunction: "Soothing & Humectant",
    technicalDescription:
      "Clear, viscous liquid that converts to pantothenic acid in the skin, accelerating barrier recovery.",
    keyBenefits: ["Soothing", "Wound Healing", "Moisturizing"],
    isPrimarySolvent: false,
    usageGuidelines: {
      minPercentage: 0.5,
      maxPercentage: 5.0,
      defaultPercentage: 2.0,
      pHMin: 4.0,
      pHMax: 7.0,
      tempStabilityValue: 50,
      solubility: "Water Soluble",
    },
  },
  {
    commercialName: "Vitamin E (Mixed Tocopherols)",
    inciName: "Tocopherol",
    categoryCode: "AP",
    supplier: "BASF",
    brand: "Covi-ox® T-50",
    internalCode: "ING-00016",
    primaryFunction: "Lipophilic Antioxidant",
    technicalDescription:
      "Amber viscous oil derived from soybeans. Prevents rancidity in oils and protects skin from free radicals.",
    keyBenefits: ["Antioxidant", "Oil Stabilizer", "Anti-aging"],
    isPrimarySolvent: false,
    usageGuidelines: {
      minPercentage: 0.1,
      maxPercentage: 1.0,
      defaultPercentage: 0.5,
      pHMin: 3.0,
      pHMax: 9.0,
      tempStabilityValue: 50,
      solubility: "Oil Soluble",
    },
  },
  {
    commercialName: "Salicylic Acid USP",
    inciName: "Salicylic Acid",
    categoryCode: "AP",
    supplier: "Novacyl",
    brand: "Rhodine®",
    internalCode: "ING-00017",
    primaryFunction: "BHA Exfoliant",
    technicalDescription:
      "Fine white needle-like powder. Oil-soluble beta-hydroxy acid that penetrates pores to clear sebum.",
    keyBenefits: ["Acne Control", "Exfoliation", "Pore Clearing"],
    isPrimarySolvent: false,
    usageGuidelines: {
      minPercentage: 0.5,
      maxPercentage: 2.0,
      defaultPercentage: 2.0,
      pHMin: 3.2,
      pHMax: 4.0,
      tempStabilityValue: 70,
      solubility: "Dispersible",
    },
  },

  // ==================== 5. SURFACTANTS (CLEANSERS / SHAMPOOS) ====================
  {
    commercialName: "Cocamidopropyl Betaine (CAPB)",
    inciName: "Cocamidopropyl Betaine",
    categoryCode: "SF",
    supplier: "Evonik",
    brand: "TEGO® Betain F 50",
    internalCode: "ING-00018",
    primaryFunction: "Amphoteric Secondary Surfactant",
    technicalDescription:
      "Clear pale yellow liquid (30% active matter). Mild coconut-derived foam booster and viscosity builder.",
    keyBenefits: ["Gentle Cleansing", "Foam Booster", "Reduces Irritation"],
    isPrimarySolvent: false,
    usageGuidelines: {
      minPercentage: 3.0,
      maxPercentage: 15.0,
      defaultPercentage: 8.0,
      pHMin: 4.5,
      pHMax: 8.0,
      tempStabilityValue: 75,
      solubility: "Water Soluble",
    },
  },
  {
    commercialName: "Plantacare® 2000 UP",
    inciName: "Decyl Glucoside",
    categoryCode: "SF",
    supplier: "BASF",
    brand: "Plantacare®",
    internalCode: "ING-00019",
    primaryFunction: "Mild Non-Ionic Surfactant",
    technicalDescription:
      "Cloudy viscous liquid derived from corn and coconut. Ultra-mild, biodegradable, sulfate-free cleanser.",
    keyBenefits: ["Sulfate-Free", "Sensitive Skin Safe", "Biodegradable"],
    isPrimarySolvent: false,
    usageGuidelines: {
      minPercentage: 5.0,
      maxPercentage: 25.0,
      defaultPercentage: 12.0,
      pHMin: 4.5,
      pHMax: 11.5,
      tempStabilityValue: 75,
      solubility: "Water Soluble",
    },
  },

  // ==================== 6. PRESERVATIVES ====================
  {
    commercialName: "Euxyl® PE 9010",
    inciName: "Phenoxyethanol, Ethylhexylglycerin",
    categoryCode: "PR",
    supplier: "Ashland",
    brand: "Euxyl®",
    internalCode: "ING-00020",
    primaryFunction: "Broad-Spectrum Preservative",
    technicalDescription:
      "Clear colorless liquid preservative effective against bacteria, yeast, and mold across a wide pH range.",
    keyBenefits: ["Broad Spectrum", "Paraben-Free", "Wide pH Stability"],
    isPrimarySolvent: false,
    usageGuidelines: {
      minPercentage: 0.5,
      maxPercentage: 1.0,
      defaultPercentage: 1.0,
      pHMin: 3.0,
      pHMax: 10.0,
      tempStabilityValue: 45,
      solubility: "Dispersible",
    },
  },
  {
    commercialName: "Liquid Germall™ Plus",
    inciName:
      "Propylene Glycol, Diazolidinyl Urea, Iodopropynyl Butylcarbamate",
    categoryCode: "PR",
    supplier: "Ashland",
    brand: "Germall™",
    internalCode: "ING-00021",
    primaryFunction: "Broad-Spectrum Preservative",
    technicalDescription:
      "Highly effective water-soluble preservative at low usage rates for emulsions and aqueous serums.",
    keyBenefits: ["Low Usage Rate", "Water Soluble", "Cost-Effective"],
    isPrimarySolvent: false,
    usageGuidelines: {
      minPercentage: 0.1,
      maxPercentage: 0.5,
      defaultPercentage: 0.5,
      pHMin: 3.0,
      pHMax: 8.0,
      tempStabilityValue: 50,
      solubility: "Water Soluble",
    },
  },

  // ==================== 7. pH ADJUSTERS ====================
  {
    commercialName: "Citric Acid (20% Solution)",
    inciName: "Aqua, Citric Acid",
    categoryCode: "PH",
    supplier: "Jungbunzlauer",
    brand: "Citric Acid",
    internalCode: "ING-00022",
    primaryFunction: "pH Adjuster (Acidifier)",
    technicalDescription:
      "Aqueous solution of citric acid used to lower the pH of cosmetic formulations to the target range.",
    keyBenefits: ["pH Control", "Chelating Support"],
    isPrimarySolvent: false,
    usageGuidelines: {
      minPercentage: 0.05,
      maxPercentage: 2.0,
      defaultPercentage: 0.2,
      pHMin: 2.0,
      pHMax: 7.0,
      tempStabilityValue: 80,
      solubility: "Water Soluble",
    },
  },
];
