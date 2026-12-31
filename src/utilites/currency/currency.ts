import { Request } from "express";
import { paymentSettingsModel } from "../../modules/DB/models/paymentSettings.model.js";
import { memoryCache } from "../cache/memoryCache.js";

export type SupportedCurrency = "EGP" | "USD";

export interface ResolvedPaymentSettings {
  usdExchangeRate: number;
  autoDetectCurrency: boolean;
  usdCheckoutEnabled: boolean;
  bundleDiscountEnabled: boolean;
  bundleDiscountPercent: number;
}

export const PAYMENT_SETTINGS_CACHE_KEY = "payment:settings";
const PAYMENT_SETTINGS_TTL_MS = 60 * 1000;

export const BUNDLE_MIN_PACKAGES = 2;
export const BUNDLE_MAX_PACKAGES = 10;

function normalizeBundlePercent(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Number(Math.min(99, num).toFixed(2));
}

/** Active bundle discount percent (0 when the offer is off). */
export function getActiveBundleDiscount(settings: ResolvedPaymentSettings): number {
  return settings.bundleDiscountEnabled ? settings.bundleDiscountPercent : 0;
}

function getDefaultExchangeRate(): number {
  const fromEnv = Number(process.env.USD_EXCHANGE_RATE);
  if (Number.isFinite(fromEnv) && fromEnv >= 1 && fromEnv <= 10000) {
    return Number(fromEnv.toFixed(4));
  }
  return 50;
}

export async function getPaymentSettings(): Promise<ResolvedPaymentSettings> {
  const cached = memoryCache.get<ResolvedPaymentSettings>(PAYMENT_SETTINGS_CACHE_KEY);
  if (cached) return cached;

  const doc = await paymentSettingsModel.findOne({ key: "default" }).lean();
  const settings: ResolvedPaymentSettings = {
    usdExchangeRate:
      doc && Number.isFinite(Number(doc.usdExchangeRate)) && Number(doc.usdExchangeRate) >= 1
        ? Number(doc.usdExchangeRate)
        : getDefaultExchangeRate(),
    autoDetectCurrency: doc ? doc.autoDetectCurrency !== false : true,
    usdCheckoutEnabled: doc ? doc.usdCheckoutEnabled === true : false,
    bundleDiscountEnabled: doc ? (doc as any).bundleDiscountEnabled === true : false,
    bundleDiscountPercent: normalizeBundlePercent((doc as any)?.bundleDiscountPercent),
  };

  memoryCache.set(PAYMENT_SETTINGS_CACHE_KEY, settings, PAYMENT_SETTINGS_TTL_MS);
  return settings;
}

export function invalidatePaymentSettingsCache(): void {
  memoryCache.delete(PAYMENT_SETTINGS_CACHE_KEY);
}

/**
 * Extracts a 2-letter ISO country code from CDN/proxy headers (Cloudflare `CF-IPCountry`).
 * Returns null if not present or unknown (e.g., localhost, Tor `T1`, unknown `XX`).
 */
export function detectCountryFromRequest(req: Request): string | null {
  const raw =
    (req.headers["cf-ipcountry"] as string | undefined) ||
    (req.headers["x-vercel-ip-country"] as string | undefined) ||
    (req.headers["x-country-code"] as string | undefined) ||
    "";

  const code = String(raw).trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(code) && code !== "XX" && code !== "T1") {
    return code;
  }

  const envFallback = String(process.env.DEFAULT_COUNTRY_CODE || "").trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(envFallback)) {
    return envFallback;
  }

  return null;
}

/**
 * Determines visitor's default checkout currency from request country:
 * - Egypt (`EG`) or undetected (e.g. localhost) -> `EGP`
 * - Any country outside Egypt -> `USD`
 */
export function detectVisitorCurrency(req: Request): {
  countryCode: string | null;
  isEgypt: boolean;
  detectedCurrency: SupportedCurrency;
} {
  const countryCode = detectCountryFromRequest(req);
  // Default to Egypt (EGP) when no geo header exists (e.g. local dev)
  const isEgypt = !countryCode || countryCode === "EG";
  return {
    countryCode: countryCode || "EG",
    isEgypt,
    detectedCurrency: isEgypt ? "EGP" : "USD",
  };
}

/**
 * Converts an amount from a package's stored currency to the target checkout currency
 * using the configured EGP-per-1-USD exchange rate.
 */
export function convertPackageAmount(
  amount: number,
  sourceCurrency: string | undefined,
  targetCurrency: SupportedCurrency,
  usdExchangeRate: number,
  autoDetectCurrency: boolean
): { amount: number; currency: string; converted: boolean } {
  const cleanSource = String(sourceCurrency || "EGP").trim().toUpperCase();
  const safeAmount = Number(Math.max(0, Number(amount) || 0).toFixed(2));
  const rate = Number.isFinite(usdExchangeRate) && usdExchangeRate >= 1 ? usdExchangeRate : 50;

  if (!autoDetectCurrency || safeAmount <= 0 || cleanSource === targetCurrency) {
    return {
      amount: safeAmount,
      currency: cleanSource,
      converted: false,
    };
  }

  if (cleanSource === "EGP" && targetCurrency === "USD") {
    const converted = Math.max(0.01, Number((safeAmount / rate).toFixed(2)));
    return {
      amount: converted,
      currency: "USD",
      converted: true,
    };
  }

  if (cleanSource === "USD" && targetCurrency === "EGP") {
    const converted = Math.max(0.01, Number((safeAmount * rate).toFixed(2)));
    return {
      amount: converted,
      currency: "EGP",
      converted: true,
    };
  }

  // Unsupported source currency (e.g. EUR) — keep native currency unchanged
  return {
    amount: safeAmount,
    currency: cleanSource,
    converted: false,
  };
}
