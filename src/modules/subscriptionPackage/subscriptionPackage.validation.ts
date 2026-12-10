import { z } from "zod";

export const createPackageSchema = z.object({
  name: z.string().min(2, "Package name is required").max(100),
  description: z.string().min(5, "Description is required").max(1000),
  price: z.number().min(0, "Price must be positive"),
  allowMonthly: z.boolean().optional().default(true),
  allowYearly: z.boolean().optional().default(true),
  annualDiscountPercent: z.number().min(0).max(80).optional().default(20),
  currency: z.string().length(3).optional().default("USD"),
  durationDays: z.number().min(1, "Duration must be at least 1 day").optional().default(365),
  features: z.array(z.string().min(1)).optional().default([]),
  activeStatus: z.boolean().optional().default(true),
});

export const updatePackageSchema = z.object({
  name: z.string().min(2, "Package name is required").max(100).optional(),
  description: z.string().min(5, "Description is required").max(1000).optional(),
  price: z.number().min(0, "Price must be positive").optional(),
  allowMonthly: z.boolean().optional(),
  allowYearly: z.boolean().optional(),
  annualDiscountPercent: z.number().min(0).max(80).optional(),
  currency: z.string().length(3).optional(),
  durationDays: z.number().min(1, "Duration must be at least 1 day").optional(),
  features: z.array(z.string().min(1)).optional(),
  activeStatus: z.boolean().optional(),
});

export const packageIdParamSchema = z.object({
  id: z.string().length(24, "Invalid package ID"),
});
