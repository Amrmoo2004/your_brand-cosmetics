import { Request, Response, NextFunction } from "express";
import crypto from "crypto";
import { subscriptionPackageModel } from "../DB/models/subscriptionPackage.model.js";
import { orderModel } from "../DB/models/order.model.js";
import { userModel } from "../DB/models/user.model.js";
import { paymentSettingsModel } from "../DB/models/paymentSettings.model.js";
import { BadRequestException } from "../../utilites/response/response.js";
import { generateKashierHash, verifyKashierWebhook, verifyKashierRedirectSignature } from "../../utilites/kashier/kashier.js";
import { encrypt } from "../../utilites/crypto/enc.js";
import { decrypt } from "../../utilites/crypto/dec.js";
import { emailEmitter } from "../../utilites/events/email.event.js";
import { memoryCache } from "../../utilites/cache/memoryCache.js";
import {
  convertPackageAmount,
  detectVisitorCurrency,
  getPaymentSettings,
  invalidatePaymentSettingsCache,
  SupportedCurrency,
} from "../../utilites/currency/currency.js";
import * as validation from "./payment.validation.js";

const SUCCESS_STATUSES = ["SUCCESS", "CAPTURED", "PAID", "COMPLETED", "APPROVED"];
const FAILURE_STATUSES = [
  "FAILURE",
  "FAILED",
  "FAIL",
  "DECLINED",
  "REJECTED",
  "CANCELLED",
  "CANCELED",
  "ERROR",
  "EXPIRED",
  "VOIDED",
];

/**
 * How many days of access a paid order grants.
 * - yearly  -> 365 days
 * - monthly -> the package's own duration if it is a short (< 365d) period, else 30 days
 * - legacy orders without a stored billing cycle keep the old behaviour (package.durationDays)
 */
function computeEffectiveBasePrice(pkg: {
  price?: number;
  offerType?: string;
  offerValue?: number;
}): number {
  const basePrice = Math.max(0, Number(pkg?.price || 0));
  const offerType = String(pkg?.offerType || "none").toLowerCase();
  const offerValue = Number(pkg?.offerValue);

  if (
    basePrice > 0 &&
    offerType === "percentage" &&
    Number.isFinite(offerValue) &&
    offerValue > 0 &&
    offerValue <= 100
  ) {
    return Number(Math.max(0, basePrice * (1 - offerValue / 100)).toFixed(2));
  }

  if (
    basePrice > 0 &&
    offerType === "fixed" &&
    Number.isFinite(offerValue) &&
    offerValue >= 0 &&
    offerValue < basePrice
  ) {
    return Number(offerValue.toFixed(2));
  }

  return Number(basePrice.toFixed(2));
}

function computeAccessDays(
  order: { billingCycle?: string | null },
  pkg: { durationDays?: number } | null | undefined,
  fallback: number
): number {
  const pkgDays = Number(pkg?.durationDays) || fallback;
  if (order.billingCycle === "yearly") return 365;
  if (order.billingCycle === "monthly") return pkgDays < 365 ? pkgDays : 30;
  return pkgDays;
}

class PaymentService {
  constructor() {}

  /**
   * Public endpoint: returns detected visitor country/currency (via Cloudflare CF-IPCountry)
   * and current exchange rate settings. Marked no-store so CDNs never mix countries across visitors.
   */
  getCurrencyContext = async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const [settings, visitor] = await Promise.all([
      getPaymentSettings(),
      Promise.resolve(detectVisitorCurrency(req)),
    ]);

    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    res.setHeader("Vary", "CF-IPCountry");

    res.status(200).json({
      message: "Currency context retrieved successfully",
      countryCode: visitor.countryCode,
      isEgypt: visitor.isEgypt,
      detectedCurrency: settings.autoDetectCurrency ? visitor.detectedCurrency : "EGP",
      usdExchangeRate: settings.usdExchangeRate,
      autoDetectCurrency: settings.autoDetectCurrency,
      usdCheckoutEnabled: settings.usdCheckoutEnabled,
      supportedCurrencies: settings.autoDetectCurrency ? ["EGP", "USD"] : ["EGP"],
    });
  };

  /**
   * Admin endpoint: update USD exchange rate & multi-currency auto-detection toggle
   */
  updatePaymentSettings = async (req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const data = validation.updatePaymentSettingsSchema.parse(req.body);
    const userId = (req as any).user._id;

    const updateFields: Record<string, unknown> = { updatedBy: userId };
    if (data.usdExchangeRate !== undefined) {
      updateFields.usdExchangeRate = Number(data.usdExchangeRate.toFixed(4));
    }
    if (data.autoDetectCurrency !== undefined) {
      updateFields.autoDetectCurrency = data.autoDetectCurrency;
    }
    if (data.usdCheckoutEnabled !== undefined) {
      updateFields.usdCheckoutEnabled = data.usdCheckoutEnabled;
    }

    const updated = await paymentSettingsModel
      .findOneAndUpdate(
        { key: "default" },
        { $set: updateFields, $setOnInsert: { key: "default" } },
        { upsert: true, returnDocument: "after", runValidators: true }
      )
      .lean();

    invalidatePaymentSettingsCache();

    res.status(200).json({
      message: "Payment currency settings updated successfully",
      settings: {
        usdExchangeRate: updated?.usdExchangeRate ?? 50,
        autoDetectCurrency: updated ? updated.autoDetectCurrency !== false : true,
        usdCheckoutEnabled: updated ? updated.usdCheckoutEnabled === true : false,
      },
    });
  };

  /**
   * Step 1: Create checkout session
   * - Validates the package
   * - Generates a unique order ID
   * - Computes HMAC hash for Kashier
   * - Saves a pending order in DB
   * - Returns checkout URL for the frontend to redirect the user
   */
  createCheckout = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const { packageId, billingCycle, currency: requestedCurrency } =
      validation.createCheckoutSchema.parse(req.body);
    const userId = (req as any).user._id;

    // 1. Validate package exists and is active
    const subscriptionPackage = await subscriptionPackageModel.findById(packageId).lean();
    if (!subscriptionPackage) {
      throw new BadRequestException("Subscription package not found");
    }
    if (!subscriptionPackage.activeStatus) {
      throw new BadRequestException("This subscription package is currently unavailable");
    }

    // 2. Check if user already has an ACTIVE (non-expired) purchase of this package
    const user = await userModel.findById(userId);
    if (!user) {
      throw new BadRequestException("User not found");
    }

    const isExpired =
      user.planStatus === "expired" ||
      Boolean(user.subscriptionEndDate && new Date() > new Date(user.subscriptionEndDate));
    const hasActivePaid = user.planStatus === "active" && !isExpired;

    const alreadyPurchased =
      hasActivePaid &&
      user.purchasedPackages.some((pkg) => pkg.toString() === packageId);
    if (alreadyPurchased) {
      throw new BadRequestException("You have already purchased this package");
    }

    // 3. Generate unique merchant order ID
    const kashierOrderId = `ORD-${crypto.randomUUID()}`;

    // 4. Get Kashier credentials from env
    const merchantId = (process.env.KASHIER_MERCHANT_ID || "").replace(/['"\r\n\s]/g, "");
    const apiKey = (process.env.KASHIER_API_KEY || "").replace(/['"\r\n\s]/g, "");
    const mode = (process.env.KASHIER_MODE || "test").replace(/['"\r\n\s]/g, "");
    const redirectUrl = (process.env.KASHIER_REDIRECT_URL || "").trim();

    if (!merchantId || !apiKey || !redirectUrl) {
      throw new BadRequestException("Payment gateway is not configured properly");
    }

    const allowMonthly = (subscriptionPackage as any).allowMonthly !== false;
    const allowYearly = (subscriptionPackage as any).allowYearly !== false;
    const effectiveCycle = !allowMonthly
      ? "yearly"
      : !allowYearly
      ? "monthly"
      : billingCycle;
    const discount = (subscriptionPackage as any).annualDiscountPercent ?? 20;
    const effectiveBasePrice = computeEffectiveBasePrice(subscriptionPackage as any);
    const finalPrice = !allowMonthly
      ? effectiveBasePrice
      : effectiveCycle === "yearly"
      ? Number((effectiveBasePrice * 12 * (1 - discount / 100)).toFixed(2))
      : effectiveBasePrice;

    if (finalPrice <= 0) {
      throw new BadRequestException("Free packages do not require payment checkout");
    }

    // Resolve checkout currency:
    // - When usdCheckoutEnabled is true: Egypt -> EGP, outside Egypt / USD choice -> USD on Kashier
    // - When usdCheckoutEnabled is false: display USD on site, but always charge EGP on Kashier
    //   (prevents Kashier "invalid credentials" when USD terminal is not yet activated on MID)
    const paymentSettings = await getPaymentSettings();
    const visitor = detectVisitorCurrency(req);
    const desiredCurrency: SupportedCurrency = requestedCurrency || visitor.detectedCurrency;
    const targetCurrency: SupportedCurrency = paymentSettings.usdCheckoutEnabled
      ? desiredCurrency
      : "EGP";
    const charge = convertPackageAmount(
      finalPrice,
      subscriptionPackage.currency || "EGP",
      targetCurrency,
      paymentSettings.usdExchangeRate,
      paymentSettings.autoDetectCurrency || !paymentSettings.usdCheckoutEnabled
    );

    const amount = charge.amount.toFixed(2);
    const currency = charge.currency;

    // 5. Generate HMAC hash for Kashier
    const hash = generateKashierHash(
      {
        merchantId,
        orderId: kashierOrderId,
        amount,
        currency,
      },
      apiKey
    );

    // 6. Save order in DB as pending
    const order = await orderModel.create({
      userId,
      packageId,
      kashierOrderId,
      amount: charge.amount,
      currency,
      billingCycle: allowMonthly ? effectiveCycle : "yearly",
      status: "pending",
    });

    // 7. Build Kashier checkout URL (always use payments.kashier.io; webhook URL is configured in Kashier dashboard)
    // Mobile wallets (Vodafone Cash, etc.) only support EGP — restrict USD checkouts to card
    const baseUrl = "https://payments.kashier.io";
    const allowedMethods = currency === "EGP" ? "card,wallet" : "card";

    const checkoutUrl = `${baseUrl}/?merchantId=${merchantId}&orderId=${kashierOrderId}&amount=${amount}&currency=${currency}&hash=${hash}&merchantRedirect=${encodeURIComponent(redirectUrl)}&allowedMethods=${allowedMethods}&mode=${mode}&display=en`;

    res.status(200).json({
      message: "Checkout session created successfully",
      checkoutUrl,
      orderId: order._id,
      kashierOrderId,
      amount: charge.amount,
      currency,
    });
  };

  /**
   * Step 1.5: Verify Kashier browser redirect callback (works on both localhost & production)
   */
  verifyRedirect = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const mode = (process.env.KASHIER_MODE || "test").replace(/['"\r\n\s]/g, "").toLowerCase();
    const userId = (req as any).user._id;
    const { merchantOrderId, paymentStatus, transactionId, signature, rawQuery } = req.body || {};

    console.log(
      `[Kashier verifyRedirect] mode=${mode} userId=${userId} orderId=${merchantOrderId} status=${paymentStatus} tx=${transactionId} hasSig=${Boolean(signature)}`
    );

    // The browser can send anything, so the redirect must be proven authentic by Kashier's
    // HMAC signature (keyed with the Payment API Key) — in BOTH test and live mode.
    // Escape hatch for troubleshooting in local TEST mode ONLY (never in production or live mode)
    const allowUnsigned =
      process.env.NODE_ENV !== "production" &&
      mode !== "live" &&
      String(process.env.KASHIER_ALLOW_UNSIGNED_REDIRECT || "").toLowerCase() === "true";

    if (signature) {
      if (!verifyKashierRedirectSignature(rawQuery || {}, String(signature))) {
        console.error("[Kashier verifyRedirect] Redirect signature mismatch — rejecting");
        throw new BadRequestException("Invalid Kashier redirect signature");
      }
    } else if (!allowUnsigned) {
      console.warn(
        "[Kashier verifyRedirect] No signature on redirect — waiting for the signed webhook instead"
      );
      res.status(200).json({
        message: "Redirect has no Kashier signature; waiting for signed webhook confirmation",
        status: "pending",
      });
      return;
    }

    // When the redirect is signed, trust ONLY the signed values — never separate client-supplied
    // fields (otherwise a valid signature from one payment could be replayed against another order).
    const signedQuery = signature ? (rawQuery as Record<string, any>) : null;
    const effOrderId = signedQuery ? signedQuery.merchantOrderId : merchantOrderId;
    const effStatus = signedQuery ? signedQuery.paymentStatus : paymentStatus;
    const effTransactionId = signedQuery ? signedQuery.transactionId : transactionId;
    const effAmount = signedQuery ? signedQuery.amount : undefined;
    const effCurrency = signedQuery ? signedQuery.currency : undefined;

    if (!effOrderId) {
      throw new BadRequestException("merchantOrderId is required");
    }

    const order = await orderModel.findOne({ kashierOrderId: String(effOrderId), userId });
    if (!order) {
      throw new BadRequestException("Order not found for this user");
    }

    if (
      effAmount !== undefined &&
      effAmount !== null &&
      Math.abs(Number(effAmount) - Number(order.amount)) > 0.01
    ) {
      console.error(
        `[Kashier verifyRedirect] Amount mismatch for ${order.kashierOrderId}: signed=${effAmount} order=${order.amount}`
      );
      throw new BadRequestException("Payment amount does not match the order");
    }

    if (
      effCurrency &&
      String(effCurrency).trim().toUpperCase() !== String(order.currency || "EGP").trim().toUpperCase()
    ) {
      console.error(
        `[Kashier verifyRedirect] Currency mismatch for ${order.kashierOrderId}: signed=${effCurrency} order=${order.currency}`
      );
      throw new BadRequestException("Payment currency does not match the order");
    }

    const statusUpper = String(effStatus || "").toUpperCase();
    const isSuccess = SUCCESS_STATUSES.includes(statusUpper);

    if (!isSuccess) {
      res.status(200).json({
        message: "Payment not completed",
        status: order.status,
      });
      return;
    }

    const subscriptionPackage = await subscriptionPackageModel
      .findById(order.packageId)
      .lean();

    const paidAt = new Date();
    const claimedOrder = await orderModel.findOneAndUpdate(
      { _id: order._id, status: { $ne: "paid" } },
      {
        $set: {
          status: "paid",
          paidAt,
          ...(effTransactionId ? { transactionId: String(effTransactionId) } : {}),
        },
      },
      { returnDocument: "after" }
    );

    if (!claimedOrder) {
      // Already activated (by webhook or an earlier redirect) — don't extend/reset the end date again
      const existingUser = await userModel
        .findById(userId)
        .select("planStatus subscriptionEndDate")
        .lean();
      res.status(200).json({
        message: "Subscription already active",
        planStatus: existingUser?.planStatus || "active",
        subscriptionEndDate: existingUser?.subscriptionEndDate,
        packageName: subscriptionPackage?.name,
      });
      return;
    }

    const durationDays = computeAccessDays(claimedOrder, subscriptionPackage, 30);
    const subscriptionEndDate = new Date();
    subscriptionEndDate.setDate(subscriptionEndDate.getDate() + durationDays);

    const updatedUser = await userModel.findByIdAndUpdate(
      userId,
      {
        $addToSet: { purchasedPackages: order.packageId },
        $set: {
          planStatus: "active",
          subscriptionEndDate,
        },
      },
      { returnDocument: "after" }
    );
    memoryCache.delete(`auth:user:${String(userId)}`);
    memoryCache.delete(`subscription:${String(userId)}`);
    memoryCache.invalidatePrefix("templates:list:");

    if (updatedUser?.email) {
      emailEmitter.emit("sendInvoiceEmail", {
        customerName:
          [updatedUser.firstName, updatedUser.lastName].filter(Boolean).join(" ") ||
          "Valued Customer",
        customerEmail: updatedUser.email,
        orderId: claimedOrder.kashierOrderId,
        transactionId: claimedOrder.transactionId,
        packageName: subscriptionPackage?.name || "Subscription Plan",
        amount: claimedOrder.amount,
        currency: claimedOrder.currency || "EGP",
        paymentMethod: claimedOrder.paymentMethod || "Card",
        paidAt: claimedOrder.paidAt || paidAt,
        subscriptionEndDate,
      });
    }

    res.status(200).json({
      message: "Subscription activated successfully",
      planStatus: "active",
      subscriptionEndDate,
      packageName: subscriptionPackage?.name,
    });
  };

  /**
   * Step 2: Handle Kashier webhook callback
   * - Verifies HMAC signature (prevents tampering)
   * - Updates order status in DB
   * - Activates purchased package for the user
   * - Saves card token (encrypted) for future renewals
   * - Sets subscription end date based on package duration
   *
   * CRITICAL: This endpoint must NOT have auth middleware.
   * Kashier calls it server-to-server.
   */
  handleWebhook = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const hasSigningKey =
        Boolean((process.env.KASHIER_API_KEY || "").trim()) ||
        Boolean((process.env.KASHIER_SECRET_KEY || "").trim());

      if (!hasSigningKey) {
        console.error("[Kashier Webhook] Neither KASHIER_API_KEY nor KASHIER_SECRET_KEY is configured");
        res.status(500).json({ message: "Payment webhook not configured" });
        return;
      }

      // 1. Verify HMAC signature using Kashier's signatureKeys-based algorithm
      // Kashier sends the signature in the x-kashier-signature header
      console.log(
        `[Kashier Webhook] received — hasHeaderSig=${Boolean(req.headers["x-kashier-signature"])} orderId=${req.body?.data?.merchantOrderId ?? req.body?.merchantOrderId}`
      );
      const receivedSignature =
        (req.headers["x-kashier-signature"] as string) ||
        (req.query.signature as string) ||
        (req.body?.data?.hash as string) ||
        (req.body?.hash as string);

      if (!receivedSignature) {
        console.error("[Kashier Webhook] Missing HMAC signature header");
        res.status(403).json({ message: "Missing signature" });
        return;
      }

      const isValid = verifyKashierWebhook(req.body, receivedSignature);
      if (!isValid) {
        console.error("[Kashier Webhook] Invalid HMAC signature — possible tampering");
        res.status(403).json({ message: "Invalid signature" });
        return;
      }

      // 2. Extract data from webhook body — Kashier nests fields inside req.body.data
      const webhookData = req.body?.data ?? req.body;
      const {
        merchantOrderId,
        transactionId,
        orderStatus,
        paymentStatus,
        status,
        cardToken,
        cardLastFour,
        cardBrand,
        paymentMethod,
        method,
      } = webhookData;

      // Support both "status" (new format) and "orderStatus/paymentStatus" (old format)
      const resolvedOrderStatus  = orderStatus  ?? status;
      const resolvedPaymentStatus = paymentStatus ?? status;

      if (!merchantOrderId) {
        console.error("[Kashier Webhook] Missing merchantOrderId in payload");
        res.status(400).json({ message: "Missing merchantOrderId" });
        return;
      }

      // 3. Find the order in our DB
      const order = await orderModel.findOne({ kashierOrderId: merchantOrderId });
      if (!order) {
        console.error(`[Kashier Webhook] Order not found: ${merchantOrderId}`);
        res.status(404).json({ message: "Order not found" });
        return;
      }

      // 4. Idempotency — if already paid, don't process again
      if (order.status === "paid") {
        console.log(`[Kashier Webhook] Order ${merchantOrderId} already paid — skipping`);
        res.status(200).json({ message: "Already processed" });
        return;
      }


      // 5. Determine payment status (case-insensitive)
      const orderStatusUpper = String(resolvedOrderStatus || "").toUpperCase();
      const paymentStatusUpper = String(resolvedPaymentStatus || "").toUpperCase();
      const isSuccess =
        SUCCESS_STATUSES.includes(orderStatusUpper) ||
        SUCCESS_STATUSES.includes(paymentStatusUpper);
      const isFailure =
        FAILURE_STATUSES.includes(orderStatusUpper) ||
        FAILURE_STATUSES.includes(paymentStatusUpper);

      if (isSuccess) {
        // Safety: the paid amount & currency must match what we asked for (when Kashier reports them)
        const reportedAmount = webhookData.amount;
        const reportedCurrency = webhookData.currency;
        if (
          reportedAmount !== undefined &&
          reportedAmount !== null &&
          reportedAmount !== "" &&
          Number.isFinite(Number(reportedAmount)) &&
          Math.abs(Number(reportedAmount) - Number(order.amount)) > 0.01
        ) {
          console.error(
            `[Kashier Webhook] Amount mismatch for ${merchantOrderId}: reported=${reportedAmount} order=${order.amount} — NOT activating`
          );
          res.status(200).json({ message: "Webhook received" });
          return;
        }
        if (
          reportedCurrency &&
          String(reportedCurrency).trim().toUpperCase() !==
            String(order.currency || "EGP").trim().toUpperCase()
        ) {
          console.error(
            `[Kashier Webhook] Currency mismatch for ${merchantOrderId}: reported=${reportedCurrency} order=${order.currency} — NOT activating`
          );
          res.status(200).json({ message: "Webhook received" });
          return;
        }

        // Atomically claim the order to prevent double-activation race with verifyRedirect
        const paidAt = new Date();
        const encryptedCardToken = cardToken ? encrypt(cardToken) : undefined;
        const claimedOrder = await orderModel.findOneAndUpdate(
          { _id: order._id, status: { $ne: "paid" } },
          {
            $set: {
              status: "paid",
              paidAt,
              ...(transactionId ? { transactionId } : {}),
              ...(paymentMethod || method ? { paymentMethod: paymentMethod || method } : {}),
              ...(encryptedCardToken ? { cardToken: encryptedCardToken } : {}),
            },
          },
          { returnDocument: "after" }
        );

        if (!claimedOrder) {
          console.log(`[Kashier Webhook] Order ${merchantOrderId} already paid — skipping`);
          res.status(200).json({ message: "Already processed" });
          return;
        }

        // 6. Fetch the package to get durationDays
        const subscriptionPackage = await subscriptionPackageModel
          .findById(claimedOrder.packageId)
          .lean();

        const durationDays = computeAccessDays(claimedOrder, subscriptionPackage, 365);

        // 7. Calculate subscription end date
        const subscriptionEndDate = new Date();
        subscriptionEndDate.setDate(subscriptionEndDate.getDate() + durationDays);

        // 8. Build the user update object
        const userUpdate: Record<string, unknown> = {
          $addToSet: { purchasedPackages: claimedOrder.packageId },
          $set: {
            planStatus: "active",
            subscriptionEndDate,
          },
        };

        // 9. Save card token on user (encrypted) if provided — for future renewals
        if (encryptedCardToken) {
          (userUpdate.$set as Record<string, unknown>).cardToken = encryptedCardToken;

          if (cardLastFour) {
            (userUpdate.$set as Record<string, unknown>).cardLastFour = cardLastFour;
          }
          if (cardBrand) {
            (userUpdate.$set as Record<string, unknown>).cardBrand = cardBrand;
          }
        }

        const updatedUser = await userModel.findByIdAndUpdate(
          claimedOrder.userId,
          userUpdate,
          { returnDocument: "after" }
        );
        memoryCache.delete(`auth:user:${String(claimedOrder.userId)}`);
        memoryCache.delete(`subscription:${String(claimedOrder.userId)}`);
        memoryCache.invalidatePrefix("templates:list:");

        if (updatedUser?.email) {
          emailEmitter.emit("sendInvoiceEmail", {
            customerName:
              [updatedUser.firstName, updatedUser.lastName].filter(Boolean).join(" ") ||
              "Valued Customer",
            customerEmail: updatedUser.email,
            orderId: claimedOrder.kashierOrderId,
            transactionId: claimedOrder.transactionId,
            packageName: subscriptionPackage?.name || "Subscription Plan",
            amount: claimedOrder.amount,
            currency: claimedOrder.currency || "EGP",
            paymentMethod: claimedOrder.paymentMethod || cardBrand || "Card",
            cardLastFour: cardLastFour || undefined,
            paidAt: claimedOrder.paidAt || paidAt,
            subscriptionEndDate,
          });
        }

        console.log(
          `[Kashier Webhook] ✅ Payment SUCCESS — Order: ${merchantOrderId}, User: ${order.userId}, Package: ${order.packageId}, Expires: ${subscriptionEndDate.toISOString()}`
        );
      } else if (isFailure) {
        // Payment explicitly failed
        order.status = "failed";
        order.transactionId = transactionId || undefined;
        order.paymentMethod = paymentMethod || undefined;
        await order.save();

        console.log(
          `[Kashier Webhook] ❌ Payment FAILED — Order: ${merchantOrderId}, Status: ${resolvedOrderStatus || resolvedPaymentStatus}`
        );
      } else {
        // Unknown / in-progress status (e.g. PENDING) — keep the order pending, a later webhook will settle it
        console.log(
          `[Kashier Webhook] ℹ️ Non-final status for ${merchantOrderId}: ${resolvedOrderStatus || resolvedPaymentStatus} — order left pending`
        );
      }

      // 10. Always respond 200 to Kashier (so it doesn't retry)
      res.status(200).json({ message: "Webhook received" });
    } catch (error) {
      console.error("[Kashier Webhook] Unexpected error:", error);
      // Still respond 200 to prevent Kashier from retrying on server errors
      res.status(200).json({ message: "Webhook received" });
    }
  };

  /**
   * Renew subscription using saved card token
   * - Decrypts the saved card token
   * - Sends a charge request to Kashier API with the token
   * - Creates a new order (will be confirmed by webhook)
   */
  renewWithToken = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const userId = (req as any).user._id;
    const user = await userModel.findById(userId);

    if (!user) {
      throw new BadRequestException("User not found");
    }

    if (!user.cardToken) {
      throw new BadRequestException(
        "No saved card found. Please make a new payment to save your card."
      );
    }

    // Find the user's last purchased package to renew
    const lastOrder = await orderModel
      .findOne({ userId, status: "paid" } as any)
      .sort({ paidAt: -1 })
      .lean();

    if (!lastOrder) {
      throw new BadRequestException("No previous subscription found to renew");
    }

    const subscriptionPackage = await subscriptionPackageModel
      .findById(lastOrder.packageId)
      .lean();

    if (!subscriptionPackage) {
      throw new BadRequestException("Original subscription package no longer exists");
    }

    if (!subscriptionPackage.activeStatus) {
      throw new BadRequestException("This subscription package is currently unavailable");
    }

    // Get Kashier credentials
    const merchantId = process.env.KASHIER_MERCHANT_ID;
    const apiKey = process.env.KASHIER_API_KEY;
    const redirectUrl = process.env.KASHIER_REDIRECT_URL;

    if (!merchantId || !apiKey || !redirectUrl) {
      throw new BadRequestException("Payment gateway is not configured properly");
    }

    // Decrypt the saved card token
    const decryptedToken = decrypt(user.cardToken);

    // Generate new order ID for the renewal
    const kashierOrderId = `RNW-${crypto.randomUUID()}`;
    const allowMonthly = (subscriptionPackage as any).allowMonthly !== false;
    const discount = (subscriptionPackage as any).annualDiscountPercent ?? 20;
    const effectiveBasePrice = computeEffectiveBasePrice(subscriptionPackage as any);
    const renewalCycle =
      !allowMonthly || lastOrder.billingCycle === "yearly" ? "yearly" : "monthly";
    const baseRenewalPrice = !allowMonthly
      ? effectiveBasePrice
      : renewalCycle === "yearly"
      ? Number((effectiveBasePrice * 12 * (1 - discount / 100)).toFixed(2))
      : effectiveBasePrice;

    const paymentSettings = await getPaymentSettings();
    const preferredCurrency: SupportedCurrency =
      paymentSettings.usdCheckoutEnabled &&
      String(lastOrder.currency || "").toUpperCase() === "USD"
        ? "USD"
        : "EGP";
    const charge = convertPackageAmount(
      baseRenewalPrice,
      subscriptionPackage.currency || "EGP",
      preferredCurrency,
      paymentSettings.usdExchangeRate,
      paymentSettings.autoDetectCurrency || !paymentSettings.usdCheckoutEnabled
    );

    const amount = charge.amount.toFixed(2);
    const currency = charge.currency;

    // Create a pending renewal order (store encrypted cardToken, never plaintext)
    const order = await orderModel.create({
      userId,
      packageId: lastOrder.packageId,
      kashierOrderId,
      amount: charge.amount,
      currency,
      billingCycle: renewalCycle,
      status: "pending",
      paymentMethod: "card_token",
      cardToken: user.cardToken,
    });

    // Build Kashier token charge URL
    // Note: The actual Kashier token-charge API endpoint and format should be
    // confirmed from your Kashier dashboard documentation.
    const hash = generateKashierHash(
      { merchantId, orderId: kashierOrderId, amount, currency },
      apiKey
    );

    const chargeUrl = `https://payments.kashier.io/?merchantId=${merchantId}&orderId=${kashierOrderId}&amount=${amount}&currency=${currency}&hash=${hash}&merchantRedirect=${encodeURIComponent(redirectUrl)}&cardToken=${encodeURIComponent(decryptedToken)}&mode=${process.env.KASHIER_MODE || "test"}&display=en`;

    res.status(200).json({
      message: "Renewal checkout created successfully",
      checkoutUrl: chargeUrl,
      orderId: order._id,
      kashierOrderId,
      amount: charge.amount,
      currency,
      package: {
        name: subscriptionPackage.name,
        price: charge.amount,
        currency,
        durationDays: subscriptionPackage.durationDays,
      },
    });
  };

  /**
   * Get user's payment orders history
   */
  getMyOrders = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const userId = (req as any).user._id;

    const orders = await orderModel
      .find({ userId })
      .select("-cardToken")
      .populate("packageId", "name description price currency durationDays")
      .sort({ createdAt: -1 })
      .lean();

    res.status(200).json({
      message: "Orders retrieved successfully",
      count: orders.length,
      orders,
    });
  };

  /**
   * Get a specific order by ID (user can only see their own)
   */
  getOrderById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const userId = (req as any).user._id;
    const orderId = String(req.params.orderId || "").trim();

    if (!orderId || !/^[a-fA-F0-9]{24}$/.test(orderId)) {
      throw new BadRequestException("Valid Order ID is required");
    }

    const order = await orderModel
      .findOne({ _id: orderId, userId } as any)
      .select("-cardToken")
      .populate("packageId", "name description price currency durationDays")
      .lean();

    if (!order) {
      throw new BadRequestException("Order not found");
    }

    res.status(200).json({
      message: "Order retrieved successfully",
      order,
    });
  };

  /**
   * Get user's subscription status
   */
  getSubscriptionStatus = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const userId = (req as any).user._id;
    const subCacheKey = `subscription:${String(userId)}`;
    const cachedSub = memoryCache.get<any>(subCacheKey);
    if (cachedSub) {
      const cachedExpired =
        cachedSub.planStatus === "expired" ||
        Boolean(
          cachedSub.subscriptionEndDate &&
            new Date() > new Date(cachedSub.subscriptionEndDate)
        );
      const effectiveCached = cachedExpired
        ? {
            ...cachedSub,
            planStatus: "expired",
            isExpired: true,
            freeTrialAvailable: false,
            daysRemaining: 0,
          }
        : cachedSub;
      res.status(200).json({
        message: "Subscription status retrieved successfully",
        subscription: effectiveCached,
      });
      return;
    }

    const user = await userModel
      .findById(userId)
      .select("planStatus subscriptionEndDate cardLastFour cardBrand purchasedPackages freeTrialFormulasUsed")
      .populate("purchasedPackages", "name price currency durationDays")
      .lean();

    if (!user) {
      throw new BadRequestException("User not found");
    }

    const now = new Date();
    const isExpired =
      user.planStatus === "expired" ||
      Boolean(user.subscriptionEndDate && now > new Date(user.subscriptionEndDate));

    const purchasedList = Array.isArray(user.purchasedPackages)
      ? user.purchasedPackages
      : [];
    const latestPkg = purchasedList[purchasedList.length - 1] as any;

    const hasActivePaid = user.planStatus === "active" && !isExpired;
    const freeTrialFormulasUsed = Number((user as any).freeTrialFormulasUsed || 0);
    const freeTrialAvailable = !hasActivePaid && !isExpired && freeTrialFormulasUsed < 1;

    const subscriptionPayload = {
      activePlan: latestPkg?.name || null,
      planStatus: isExpired ? "expired" : user.planStatus,
      subscriptionEndDate: user.subscriptionEndDate || null,
      isExpired,
      freeTrialAvailable,
      freeTrialFormulasUsed,
      freeTrialLimit: 1,
      daysRemaining: user.subscriptionEndDate
        ? Math.max(0, Math.ceil((new Date(user.subscriptionEndDate).getTime() - now.getTime()) / (1000 * 60 * 60 * 24)))
        : 0,
      hasSavedCard: !!user.cardLastFour,
      cardLastFour: user.cardLastFour || null,
      cardBrand: user.cardBrand || null,
      purchasedPackages: user.purchasedPackages,
    };
    memoryCache.set(subCacheKey, subscriptionPayload, 30 * 1000);

    res.status(200).json({
      message: "Subscription status retrieved successfully",
      subscription: subscriptionPayload,
    });
  };
}

export const paymentService = new PaymentService();
