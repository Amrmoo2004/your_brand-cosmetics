import { z } from "zod";

export const createCheckoutSchema = z.object({
  packageId: z.string().length(24, "Invalid package ID"),
  billingCycle: z.enum(["monthly", "yearly"]).optional().default("monthly"),
  currency: z.enum(["EGP", "USD"]).optional(),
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
  })
  .refine(
    (data) =>
      data.usdExchangeRate !== undefined ||
      data.autoDetectCurrency !== undefined ||
      data.usdCheckoutEnabled !== undefined,
    { message: "At least one setting field must be provided" }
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
