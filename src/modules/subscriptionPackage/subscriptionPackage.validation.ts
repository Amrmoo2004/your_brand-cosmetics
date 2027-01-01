import { z } from "zod";

const offerTypeSchema = z.enum(["none", "percentage", "fixed"]);

export const createPackageSchema = z
  .object({
    name: z.string().min(2, "Package name is required").max(100),
    description: z.string().min(5, "Description is required").max(1000),
    price: z.number().min(0, "Price must be positive"),
    usdPrice: z.number().min(0, "International USD price cannot be negative").nullable().optional(),
    allowMonthly: z.boolean().optional().default(true),
    allowYearly: z.boolean().optional().default(true),
    annualDiscountPercent: z.number().min(0).max(80).optional().default(20),
    offerType: offerTypeSchema.optional().default("none"),
    offerValue: z.number().min(0).optional().default(0),
    usdOfferValue: z.number().min(0, "International fixed offer price cannot be negative").nullable().optional(),
    offerLabel: z.string().trim().max(40).optional().default(""),
    currency: z.string().length(3).optional().default("USD"),
    durationDays: z.number().min(1, "Duration must be at least 1 day").optional().default(365),
    features: z.array(z.string().min(1)).optional().default([]),
    activeStatus: z.boolean().optional().default(true),
  })
  .superRefine((data, ctx) => {
    if (data.offerType === "percentage" && (data.offerValue <= 0 || data.offerValue > 100)) {
      ctx.addIssue({
        code: "custom",
        path: ["offerValue"],
        message: "Discount percentage must be between 1 and 100",
      });
    }
    if (data.offerType === "fixed" && data.offerValue >= data.price) {
      ctx.addIssue({
        code: "custom",
        path: ["offerValue"],
        message: "Fixed offer price must be lower than the package price",
      });
    }
    if (
      data.offerType === "fixed" &&
      data.usdOfferValue !== undefined &&
      data.usdOfferValue !== null &&
      data.usdPrice !== undefined &&
      data.usdPrice !== null &&
      data.usdPrice > 0 &&
      data.usdOfferValue >= data.usdPrice
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["usdOfferValue"],
        message: "International fixed offer price must be lower than the international USD price",
      });
    }
  });

export const updatePackageSchema = z
  .object({
    name: z.string().min(2, "Package name is required").max(100).optional(),
    description: z.string().min(5, "Description is required").max(1000).optional(),
    price: z.number().min(0, "Price must be positive").optional(),
    usdPrice: z.number().min(0, "International USD price cannot be negative").nullable().optional(),
    allowMonthly: z.boolean().optional(),
    allowYearly: z.boolean().optional(),
    annualDiscountPercent: z.number().min(0).max(80).optional(),
    offerType: offerTypeSchema.optional(),
    offerValue: z.number().min(0).optional(),
    usdOfferValue: z.number().min(0, "International fixed offer price cannot be negative").nullable().optional(),
    offerLabel: z.string().trim().max(40).optional(),
    currency: z.string().length(3).optional(),
    durationDays: z.number().min(1, "Duration must be at least 1 day").optional(),
    features: z.array(z.string().min(1)).optional(),
    activeStatus: z.boolean().optional(),
  })
  .superRefine((data, ctx) => {
    if (
      data.offerType === "percentage" &&
      data.offerValue !== undefined &&
      (data.offerValue <= 0 || data.offerValue > 100)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["offerValue"],
        message: "Discount percentage must be between 1 and 100",
      });
    }
    if (
      data.offerType === "fixed" &&
      data.offerValue !== undefined &&
      data.price !== undefined &&
      data.offerValue >= data.price
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["offerValue"],
        message: "Fixed offer price must be lower than the package price",
      });
    }
    if (
      data.offerType === "fixed" &&
      data.usdOfferValue !== undefined &&
      data.usdOfferValue !== null &&
      data.usdPrice !== undefined &&
      data.usdPrice !== null &&
      data.usdPrice > 0 &&
      data.usdOfferValue >= data.usdPrice
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["usdOfferValue"],
        message: "International fixed offer price must be lower than the international USD price",
      });
    }
  });

export const packageIdParamSchema = z.object({
  id: z.string().length(24, "Invalid package ID"),
});
