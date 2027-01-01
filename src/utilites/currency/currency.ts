import { Request } from "express";
import { paymentSettingsModel } from "../../modules/DB/models/paymentSettings.model.js";
import { memoryCache } from "../cache/memoryCache.js";

export type SupportedCurrency = "EGP" | "USD";
export type SupportedLanguage = "ar" | "en";

export const ARAB_COUNTRY_CODES = new Set([
  "EG", // Egypt
  "SA", // Saudi Arabia
  "AE", // United Arab Emirates
  "KW", // Kuwait
  "QA", // Qatar
  "BH", // Bahrain
  "OM", // Oman
  "JO", // Jordan
  "LB", // Lebanon
  "SY", // Syria
  "IQ", // Iraq
  "PS", // Palestine
  "YE", // Yemen
  "LY", // Libya
  "TN", // Tunisia
  "DZ", // Algeria
  "MA", // Morocco
  "SD", // Sudan
  "MR", // Mauritania
  "SO", // Somalia
  "DJ", // Djibouti
  "KM", // Comoros
]);

export function isArabCountry(countryCode: string | null | undefined): boolean {
  const code = String(countryCode || "").trim().toUpperCase();
  return ARAB_COUNTRY_CODES.has(code);
}

export function getLanguageForCountry(countryCode: string | null | undefined): SupportedLanguage {
  return isArabCountry(countryCode) ? "ar" : "en";
}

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
 * In production, only `CF-IPCountry` is trusted to prevent client header spoofing.
 * Returns null if not present or unknown (e.g., localhost, Tor `T1`, unknown `XX`).
 */
export function detectCountryFromRequest(req: Request): string | null {
  const isProd = process.env.NODE_ENV === "production";
  const raw = isProd
    ? (req.headers["cf-ipcountry"] as string | undefined) || ""
    : (req.headers["cf-ipcountry"] as string | undefined) ||
      (req.headers["x-vercel-ip-country"] as string | undefined) ||
      (req.headers["x-country-code"] as string | undefined) ||
      "";

  const code = String(raw).trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(code) && code !== "XX" && code !== "T1") {
    return code;
  }

  if (!isProd) {
    const envFallback = String(process.env.DEFAULT_COUNTRY_CODE || "").trim().toUpperCase();
    if (/^[A-Z]{2}$/.test(envFallback)) {
      return envFallback;
    }
  }

  return null;
}

/**
 * Determines visitor's default checkout currency and language from request country:
 * - In development/non-prod when undetected (e.g. localhost) -> `EG` (`EGP`, `ar`)
 * - In production when undetected / unknown (`XX`, `T1`) -> `XX` (non-Egypt: `USD`, `en`)
 * - Egypt (`EG`) -> `EGP` (`ar`)
 * - Arab countries outside Egypt -> `USD` (`ar`)
 * - Outside Arab countries -> `USD` (`en`)
 */
export function detectVisitorCurrency(req: Request): {
  countryCode: string;
  isEgypt: boolean;
  isArabCountry: boolean;
  detectedCurrency: SupportedCurrency;
  detectedLanguage: SupportedLanguage;
} {
  const isProd = process.env.NODE_ENV === "production";
  const countryCode = detectCountryFromRequest(req);
  const resolvedCountry = countryCode || (isProd ? "XX" : "EG");
  const isEgypt = resolvedCountry === "EG";
  const arab = isArabCountry(resolvedCountry);
  return {
    countryCode: resolvedCountry,
    isEgypt,
    isArabCountry: arab,
    detectedCurrency: isEgypt ? "EGP" : "USD",
    detectedLanguage: getLanguageForCountry(resolvedCountry),
  };
}

/**
 * Projects a package for a non-admin visitor so API responses never leak
 * the other region's price (`usdPrice` / `usdOfferValue`).
 */
export function projectPackageForVisitor<T extends Record<string, any>>(
  pkg: T,
  targetCurrency: SupportedCurrency,
  settings: ResolvedPaymentSettings
): T {
  const projected: Record<string, any> = { ...pkg };
  delete projected.usdPrice;
  delete projected.usdOfferValue;

  const nativeCurrency = String(pkg?.currency || "EGP").trim().toUpperCase();
  const basePrice = Math.max(0, Number(pkg?.price) || 0);
  const rawUsdPrice = Number(pkg?.usdPrice);
  const hasCustomUsd = Number.isFinite(rawUsdPrice) && rawUsdPrice > 0;
  const offerType = String(pkg?.offerType || "none").toLowerCase();
  const rawOfferValue = Number(pkg?.offerValue);

  if (settings.autoDetectCurrency && targetCurrency === "USD" && nativeCurrency === "EGP") {
    if (hasCustomUsd) {
      const usdPrice = Number(rawUsdPrice.toFixed(2));
      projected.price = usdPrice;
      projected.currency = "USD";

      if (offerType === "fixed") {
        const hasExplicitUsdOffer =
          pkg?.usdOfferValue !== null &&
          pkg?.usdOfferValue !== undefined &&
          pkg?.usdOfferValue !== "";
        const rawUsdOffer = Number(pkg?.usdOfferValue);

        if (
          hasExplicitUsdOffer &&
          Number.isFinite(rawUsdOffer) &&
          rawUsdOffer >= 0 &&
          rawUsdOffer < usdPrice
        ) {
          projected.offerValue = Number(rawUsdOffer.toFixed(2));
        } else if (
          basePrice > 0 &&
          Number.isFinite(rawOfferValue) &&
          rawOfferValue >= 0 &&
          rawOfferValue < basePrice
        ) {
          projected.offerValue = Number((usdPrice * (rawOfferValue / basePrice)).toFixed(2));
        }
      }
    } else {
      projected.price = convertPackageAmount(
        basePrice,
        "EGP",
        "USD",
        settings.usdExchangeRate,
        true
      ).amount;
      projected.currency = "USD";

      if (
        offerType === "fixed" &&
        Number.isFinite(rawOfferValue) &&
        rawOfferValue >= 0 &&
        rawOfferValue < basePrice
      ) {
        projected.offerValue =
          rawOfferValue === 0
            ? 0
            : convertPackageAmount(
                rawOfferValue,
                "EGP",
                "USD",
                settings.usdExchangeRate,
                true
              ).amount;
      }
    }
  }

  return projected as T;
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
