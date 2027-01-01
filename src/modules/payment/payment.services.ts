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
  BUNDLE_MAX_PACKAGES,
  BUNDLE_MIN_PACKAGES,
  convertPackageAmount,
  detectVisitorCurrency,
  getActiveBundleDiscount,
  getPaymentSettings,
  invalidatePaymentSettingsCache,
  ResolvedPaymentSettings,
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
function computeEffectiveBasePrice(
  pkg: {
    price?: number;
    usdPrice?: number | null;
    offerType?: string;
    offerValue?: number;
    usdOfferValue?: number | null;
  },
  useCustomUsd = false
): number {
  const egyptBasePrice = Math.max(0, Number(pkg?.price || 0));
  const basePrice = useCustomUsd
    ? Math.max(0, Number(pkg?.usdPrice || 0))
    : egyptBasePrice;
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

  if (basePrice > 0 && offerType === "fixed") {
    if (useCustomUsd) {
      const hasExplicitUsdOffer =
        pkg?.usdOfferValue !== null &&
        pkg?.usdOfferValue !== undefined;
      const rawUsdOffer = Number(pkg?.usdOfferValue);
      if (
        hasExplicitUsdOffer &&
        Number.isFinite(rawUsdOffer) &&
        rawUsdOffer >= 0 &&
        rawUsdOffer < basePrice
      ) {
        return Number(rawUsdOffer.toFixed(2));
      }
      if (
        egyptBasePrice > 0 &&
        Number.isFinite(offerValue) &&
        offerValue >= 0 &&
        offerValue < egyptBasePrice
      ) {
        return Number((basePrice * (offerValue / egyptBasePrice)).toFixed(2));
      }
    } else if (
      Number.isFinite(offerValue) &&
      offerValue >= 0 &&
      offerValue < basePrice
    ) {
      return Number(offerValue.toFixed(2));
    }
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

type BillingCycle = "monthly" | "yearly";

/** Price of one package for the requested cycle (offer + annual discount), in its active regional currency. */
function computePackageCharge(
  pkg: any,
  billingCycle: string | null | undefined,
  useCustomUsd = false
): { effectiveCycle: BillingCycle; finalPrice: number } {
  const allowMonthly = pkg?.allowMonthly !== false;
  const allowYearly = pkg?.allowYearly !== false;
  const effectiveCycle: BillingCycle = !allowMonthly
    ? "yearly"
    : !allowYearly
    ? "monthly"
    : billingCycle === "yearly"
    ? "yearly"
    : "monthly";
  const discount = pkg?.annualDiscountPercent ?? 20;
  const effectiveBasePrice = computeEffectiveBasePrice(pkg, useCustomUsd);
  const finalPrice =
    allowMonthly && effectiveCycle === "yearly"
      ? Number((effectiveBasePrice * 12 * (1 - discount / 100)).toFixed(2))
      : effectiveBasePrice;
  return { effectiveCycle, finalPrice };
}

/**
 * Server-side quote for one or more packages paid in a single Kashier order.
 * The bundle discount is applied on the combined total when 2+ packages are bought together.
 * Never trust prices or currencies sent by the browser — this is the only source of the charged amount.
 */
export function quoteOrder(
  packages: any[],
  billingCycle: string | null | undefined,
  targetCurrency: SupportedCurrency,
  settings: ResolvedPaymentSettings,
  bundleDiscountPercent: number
): {
  amount: number;
  subtotal: number;
  currency: string;
  billingCycle: BillingCycle;
  discountPercent: number;
} {
  const isBundle = packages.length >= BUNDLE_MIN_PACKAGES;
  const items = packages.map((pkg) => {
    const nativeCurrency = String(pkg?.currency || "EGP").trim().toUpperCase();
    const rawUsdPrice = Number(pkg?.usdPrice);
    const useCustomUsd =
      settings.autoDetectCurrency &&
      targetCurrency === "USD" &&
      nativeCurrency === "EGP" &&
      Number.isFinite(rawUsdPrice) &&
      rawUsdPrice > 0;

    const { effectiveCycle, finalPrice } = computePackageCharge(
      pkg,
      billingCycle,
      useCustomUsd
    );
    if (finalPrice <= 0) {
      throw new BadRequestException(
        isBundle
          ? `"${pkg?.name || "Package"}" is free and cannot be part of a paid bundle`
          : "Free packages do not require payment checkout"
      );
    }

    const charge = useCustomUsd
      ? settings.usdCheckoutEnabled
        ? { amount: finalPrice, currency: "USD", converted: false }
        : convertPackageAmount(
            finalPrice,
            "USD",
            "EGP",
            settings.usdExchangeRate,
            true
          )
      : convertPackageAmount(
          finalPrice,
          nativeCurrency,
          settings.autoDetectCurrency && settings.usdCheckoutEnabled
            ? targetCurrency
            : "EGP",
          settings.usdExchangeRate,
          settings.autoDetectCurrency || !settings.usdCheckoutEnabled
        );
    return { effectiveCycle, charge };
  });

  const currencies = new Set(items.map((i) => i.charge.currency));
  if (currencies.size > 1) {
    throw new BadRequestException("Bundled packages must be priced in the same currency");
  }
  // Users have a single subscription end date, so every package in one order must share a cycle
  const cycles = new Set(items.map((i) => i.effectiveCycle));
  if (cycles.size > 1) {
    throw new BadRequestException("Bundled packages must share the same billing cycle");
  }

  const subtotal = Number(items.reduce((sum, i) => sum + i.charge.amount, 0).toFixed(2));
  const discountPercent = isBundle ? Math.max(0, Math.min(99, bundleDiscountPercent)) : 0;
  const amount = Number((subtotal * (1 - discountPercent / 100)).toFixed(2));
  if (amount <= 0) {
    throw new BadRequestException("Order total must be greater than zero");
  }

  return {
    amount,
    subtotal,
    currency: items[0]!.charge.currency,
    billingCycle: items[0]!.effectiveCycle,
    discountPercent,
  };
}

/** All package IDs granted by an order (bundle orders store `packageIds`). */
function getOrderPackageIds(order: { packageId?: any; packageIds?: any[] | null }): any[] {
  return Array.isArray(order.packageIds) && order.packageIds.length > 0
    ? order.packageIds
    : order.packageId
    ? [order.packageId]
    : [];
}

async function loadOrderPackages(order: { packageId?: any; packageIds?: any[] | null }) {
  const ids = getOrderPackageIds(order);
  const packages = ids.length
    ? await subscriptionPackageModel.find({ _id: { $in: ids } }).lean()
    : [];
  const names = packages.map((p: any) => p?.name).filter(Boolean);
  return {
    ids,
    packages,
    packageName: names.length ? names.join(" + ") : undefined,
  };
}

function computeOrderAccessDays(
  order: { billingCycle?: string | null },
  packages: any[],
  fallback: number
): number {
  if (!packages.length) return computeAccessDays(order, null, fallback);
  return Math.max(...packages.map((pkg) => computeAccessDays(order, pkg, fallback)));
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
      isArabCountry: visitor.isArabCountry,
      detectedLanguage: visitor.detectedLanguage,
      detectedCurrency: settings.autoDetectCurrency ? visitor.detectedCurrency : "EGP",
      usdExchangeRate: settings.usdExchangeRate,
      autoDetectCurrency: settings.autoDetectCurrency,
      usdCheckoutEnabled: settings.usdCheckoutEnabled,
      bundleDiscountEnabled: settings.bundleDiscountEnabled,
      bundleDiscountPercent: settings.bundleDiscountPercent,
      supportedCurrencies: [settings.autoDetectCurrency ? visitor.detectedCurrency : "EGP"],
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
    if (data.bundleDiscountEnabled !== undefined) {
      updateFields.bundleDiscountEnabled = data.bundleDiscountEnabled;
    }
    if (data.bundleDiscountPercent !== undefined) {
      updateFields.bundleDiscountPercent = Number(data.bundleDiscountPercent.toFixed(2));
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
        bundleDiscountEnabled: updated ? (updated as any).bundleDiscountEnabled === true : false,
        bundleDiscountPercent: Number((updated as any)?.bundleDiscountPercent) || 0,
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
    const {
      packageId,
      packageIds: rawPackageIds,
      billingCycle,
    } = validation.createCheckoutSchema.parse(req.body);
    const userId = (req as any).user._id;

    const requestedIds = [
      ...new Set((rawPackageIds?.length ? rawPackageIds : [packageId]).filter(Boolean) as string[]),
    ];
    const isBundle = requestedIds.length >= BUNDLE_MIN_PACKAGES;
    if (requestedIds.length > BUNDLE_MAX_PACKAGES) {
      throw new BadRequestException(`You can bundle up to ${BUNDLE_MAX_PACKAGES} packages`);
    }

    const paymentSettings = await getPaymentSettings();
    const bundleDiscountPercent = getActiveBundleDiscount(paymentSettings);
    if (isBundle && bundleDiscountPercent <= 0) {
      throw new BadRequestException("The bundle offer is not available right now");
    }

    // 1. Validate packages exist and are active (keep the requested order)
    const foundPackages = await subscriptionPackageModel
      .find({ _id: { $in: requestedIds } })
      .lean();
    const packagesById = new Map(foundPackages.map((p: any) => [String(p._id), p]));
    const selectedPackages = requestedIds.map((id) => packagesById.get(id));
    if (selectedPackages.some((p) => !p)) {
      throw new BadRequestException("Subscription package not found");
    }
    const inactive = selectedPackages.find((p: any) => !p.activeStatus);
    if (inactive) {
      throw new BadRequestException(
        isBundle
          ? `"${(inactive as any).name}" is currently unavailable`
          : "This subscription package is currently unavailable"
      );
    }
    const subscriptionPackage = selectedPackages[0] as any;

    // 2. Check if user already has an ACTIVE (non-expired) purchase of any of these packages
    const user = await userModel.findById(userId);
    if (!user) {
      throw new BadRequestException("User not found");
    }

    const isExpired =
      user.planStatus === "expired" ||
      Boolean(user.subscriptionEndDate && new Date() > new Date(user.subscriptionEndDate));
    const hasActivePaid = user.planStatus === "active" && !isExpired;

    if (hasActivePaid) {
      const owned = new Set(user.purchasedPackages.map((pkg) => pkg.toString()));
      const alreadyOwned = selectedPackages.find((p: any) => owned.has(String(p._id)));
      if (alreadyOwned) {
        throw new BadRequestException(
          isBundle
            ? `You have already purchased "${(alreadyOwned as any).name}"`
            : "You have already purchased this package"
        );
      }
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

    // Resolve region strictly from server-side geo header (never trust req.body.currency):
    // - Egypt -> EGP
    // - Outside Egypt -> USD pricing (custom usdPrice or exchange rate);
    //   if usdCheckoutEnabled is false, Kashier settles the EGP equivalent of the USD price.
    const visitor = detectVisitorCurrency(req);
    const regionCurrency: SupportedCurrency = paymentSettings.autoDetectCurrency
      ? visitor.detectedCurrency
      : "EGP";
    const quote = quoteOrder(
      selectedPackages,
      billingCycle,
      regionCurrency,
      paymentSettings,
      bundleDiscountPercent
    );

    const amount = quote.amount.toFixed(2);
    const currency = quote.currency;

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
      packageId: subscriptionPackage._id,
      ...(isBundle
        ? {
            packageIds: selectedPackages.map((p: any) => p._id),
            subtotalAmount: quote.subtotal,
            bundleDiscountPercent: quote.discountPercent,
          }
        : {}),
      kashierOrderId,
      amount: quote.amount,
      currency,
      billingCycle: quote.billingCycle,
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
      amount: quote.amount,
      currency,
      ...(isBundle
        ? { subtotal: quote.subtotal, bundleDiscountPercent: quote.discountPercent }
        : {}),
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

    if (effAmount !== undefined && effAmount !== null && effAmount !== "") {
      const parsedAmount = Number(effAmount);
      if (!Number.isFinite(parsedAmount) || Math.abs(parsedAmount - Number(order.amount)) > 0.01) {
        console.error(
          `[Kashier verifyRedirect] Amount mismatch for ${order.kashierOrderId}: signed=${effAmount} order=${order.amount}`
        );
        throw new BadRequestException("Payment amount does not match the order");
      }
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

    const orderPackages = await loadOrderPackages(order);

    const paidAt = new Date();
    // Only pending orders may transition to paid (prevents replaying a refunded/failed order)
    const claimedOrder = await orderModel.findOneAndUpdate(
      { _id: order._id, status: "pending" },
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
      if (order.status !== "paid") {
        res.status(200).json({
          message: "Order cannot be activated in its current state",
          status: order.status,
        });
        return;
      }
      // Already activated (by webhook or an earlier redirect) — don't extend/reset the end date again
      const existingUser = await userModel
        .findById(userId)
        .select("planStatus subscriptionEndDate")
        .lean();
      res.status(200).json({
        message: "Subscription already active",
        planStatus: existingUser?.planStatus || "active",
        subscriptionEndDate: existingUser?.subscriptionEndDate,
        packageName: orderPackages.packageName,
      });
      return;
    }

    const durationDays = computeOrderAccessDays(claimedOrder, orderPackages.packages, 30);
    const candidateEndDate = new Date();
    candidateEndDate.setDate(candidateEndDate.getDate() + durationDays);

    // Never shorten an existing active subscription (e.g. yearly user adding a monthly bundle)
    const currentUser = await userModel
      .findById(userId)
      .select("planStatus subscriptionEndDate")
      .lean();
    const existingEnd =
      currentUser?.planStatus === "active" && currentUser?.subscriptionEndDate
        ? new Date(currentUser.subscriptionEndDate)
        : null;
    const subscriptionEndDate =
      existingEnd && existingEnd.getTime() > candidateEndDate.getTime()
        ? existingEnd
        : candidateEndDate;

    const updatedUser = await userModel.findByIdAndUpdate(
      userId,
      {
        $addToSet: { purchasedPackages: { $each: orderPackages.ids } },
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
        packageName: orderPackages.packageName || "Subscription Plan",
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
      packageName: orderPackages.packageName,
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
        if (reportedAmount !== undefined && reportedAmount !== null && reportedAmount !== "") {
          const parsedReportedAmount = Number(reportedAmount);
          if (
            !Number.isFinite(parsedReportedAmount) ||
            Math.abs(parsedReportedAmount - Number(order.amount)) > 0.01
          ) {
            console.error(
              `[Kashier Webhook] Amount mismatch for ${merchantOrderId}: reported=${reportedAmount} order=${order.amount} — NOT activating`
            );
            res.status(200).json({ message: "Webhook received" });
            return;
          }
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

        // Atomically claim ONLY pending orders (prevents double-activation race and refund replay)
        const paidAt = new Date();
        const encryptedCardToken = cardToken ? encrypt(cardToken) : undefined;
        const claimedOrder = await orderModel.findOneAndUpdate(
          { _id: order._id, status: "pending" },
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
          console.log(`[Kashier Webhook] Order ${merchantOrderId} not pending (${order.status}) — skipping`);
          res.status(200).json({ message: "Already processed" });
          return;
        }

        // 6. Fetch the order's package(s) to get durationDays
        const orderPackages = await loadOrderPackages(claimedOrder);

        const durationDays = computeOrderAccessDays(claimedOrder, orderPackages.packages, 365);

        // 7. Calculate subscription end date (never shorten an existing active subscription)
        const candidateEndDate = new Date();
        candidateEndDate.setDate(candidateEndDate.getDate() + durationDays);
        const currentUser = await userModel
          .findById(claimedOrder.userId)
          .select("planStatus subscriptionEndDate")
          .lean();
        const existingEnd =
          currentUser?.planStatus === "active" && currentUser?.subscriptionEndDate
            ? new Date(currentUser.subscriptionEndDate)
            : null;
        const subscriptionEndDate =
          existingEnd && existingEnd.getTime() > candidateEndDate.getTime()
            ? existingEnd
            : candidateEndDate;

        // 8. Build the user update object
        const userUpdate: Record<string, unknown> = {
          $addToSet: { purchasedPackages: { $each: orderPackages.ids } },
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
            packageName: orderPackages.packageName || "Subscription Plan",
            amount: claimedOrder.amount,
            currency: claimedOrder.currency || "EGP",
            paymentMethod: claimedOrder.paymentMethod || cardBrand || "Card",
            cardLastFour: cardLastFour || undefined,
            paidAt: claimedOrder.paidAt || paidAt,
            subscriptionEndDate,
          });
        }

        console.log(
          `[Kashier Webhook] ✅ Payment SUCCESS — Order: ${merchantOrderId}, User: ${order.userId}, Packages: ${orderPackages.ids.map(String).join(",")}, Expires: ${subscriptionEndDate.toISOString()}`
        );
      } else if (isFailure) {
        // Payment explicitly failed — only transition pending orders (never overwrite paid/refunded)
        await orderModel.findOneAndUpdate(
          { _id: order._id, status: "pending" },
          {
            $set: {
              status: "failed",
              ...(transactionId ? { transactionId } : {}),
              ...(paymentMethod || method ? { paymentMethod: paymentMethod || method } : {}),
            },
          }
        );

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

    const { packages: renewalPackages } = await loadOrderPackages(lastOrder);
    const renewalIds = getOrderPackageIds(lastOrder).map(String);

    if (!renewalPackages.length || renewalPackages.length !== renewalIds.length) {
      throw new BadRequestException("Original subscription package no longer exists");
    }

    const unavailable = renewalPackages.find((p: any) => !p.activeStatus);
    if (unavailable) {
      throw new BadRequestException("This subscription package is currently unavailable");
    }
    const subscriptionPackage = renewalPackages[0] as any;
    const isBundleRenewal = renewalPackages.length >= BUNDLE_MIN_PACKAGES;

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

    const paymentSettings = await getPaymentSettings();
    const visitor = detectVisitorCurrency(req);
    const regionCurrency: SupportedCurrency = paymentSettings.autoDetectCurrency
      ? visitor.detectedCurrency
      : "EGP";
    // Bundle renewals keep the bundle discount only while the offer is still active
    const quote = quoteOrder(
      renewalPackages,
      lastOrder.billingCycle || "monthly",
      regionCurrency,
      paymentSettings,
      isBundleRenewal ? getActiveBundleDiscount(paymentSettings) : 0
    );

    const amount = quote.amount.toFixed(2);
    const currency = quote.currency;

    // Create a pending renewal order (store encrypted cardToken, never plaintext)
    const order = await orderModel.create({
      userId,
      packageId: subscriptionPackage._id,
      ...(isBundleRenewal
        ? {
            packageIds: renewalPackages.map((p: any) => p._id),
            subtotalAmount: quote.subtotal,
            bundleDiscountPercent: quote.discountPercent,
          }
        : {}),
      kashierOrderId,
      amount: quote.amount,
      currency,
      billingCycle: quote.billingCycle,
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
      amount: quote.amount,
      currency,
      package: {
        name: renewalPackages.map((p: any) => p.name).join(" + "),
        price: quote.amount,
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
      .populate("packageIds", "name price currency durationDays")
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
      .populate("packageIds", "name price currency durationDays")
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
