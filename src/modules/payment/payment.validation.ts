import { z } from "zod";

const objectIdSchema = z.string().regex(/^[a-fA-F0-9]{24}$/, "Invalid package ID");

export const createCheckoutSchema = z
  .object({
    packageId: objectIdSchema.optional(),
    // Bundle checkout: buy several packages in one payment (bundle discount applies to 2+)
    packageIds: z.array(objectIdSchema).min(1).max(10).optional(),
    billingCycle: z.enum(["monthly", "yearly"]).optional().default("monthly"),
    currency: z.enum(["EGP", "USD"]).optional(),
  })
  .refine((data) => Boolean(data.packageId) || Boolean(data.packageIds?.length), {
    message: "packageId or packageIds is required",
  });

export const updatePaymentSettingsSchema = z
  .object({
    usdExchangeRate: z
      .number()
      .min(1, "Exchange rate must be at least 1 EGP per USD")
      .max(10000, "Exchange rate is too high")
      .optional(),
    autoDetectCurrency: z.boolean().optional(),
    usdCheckoutEnabled: z.boolean().optional(),
    bundleDiscountEnabled: z.boolean().optional(),
    bundleDiscountPercent: z
      .number()
      .min(0, "Bundle discount cannot be negative")
      .max(99, "Bundle discount must be lower than 100%")
      .optional(),
  })
  .refine(
    (data) =>
      data.usdExchangeRate !== undefined ||
      data.autoDetectCurrency !== undefined ||
      data.usdCheckoutEnabled !== undefined ||
      data.bundleDiscountEnabled !== undefined ||
      data.bundleDiscountPercent !== undefined,
    { message: "At least one setting field must be provided" }
  )
  .refine(
    (data) =>
      data.bundleDiscountEnabled !== true ||
      (data.bundleDiscountPercent !== undefined && data.bundleDiscountPercent > 0),
    { message: "Bundle discount percent must be greater than 0 when the offer is enabled" }
  );

// Kashier webhook payload validation (flexible to accept Kashier's callback structure)
export const kashierWebhookBodySchema = z.object({
  merchantOrderId: z.string().min(1),
  orderId: z.string().optional(),
  transactionId: z.string().optional(),
  orderStatus: z.string().optional(),
  paymentStatus: z.string().optional(),
  amount: z.union([z.string(), z.number()]).optional(),
  currency: z.string().optional(),
  hash: z.string().optional(),
});
