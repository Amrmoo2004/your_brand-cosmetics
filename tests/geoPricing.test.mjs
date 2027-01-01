import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";

const originalNodeEnv = process.env.NODE_ENV;
const originalFallback = process.env.DEFAULT_COUNTRY_CODE;

const {
  ARAB_COUNTRY_CODES,
  isArabCountry,
  getLanguageForCountry,
  detectCountryFromRequest,
  detectVisitorCurrency,
  projectPackageForVisitor,
} = await import("../dist/utilites/currency/currency.js");
const { quoteOrder } = await import("../dist/modules/payment/payment.services.js");
const { createPackageSchema, updatePackageSchema } = await import(
  "../dist/modules/subscriptionPackage/subscriptionPackage.validation.js"
);

afterEach(() => {
  if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = originalNodeEnv;
  if (originalFallback === undefined) delete process.env.DEFAULT_COUNTRY_CODE;
  else process.env.DEFAULT_COUNTRY_CODE = originalFallback;
});

const baseSettings = {
  usdExchangeRate: 50,
  autoDetectCurrency: true,
  usdCheckoutEnabled: false,
  bundleDiscountEnabled: true,
  bundleDiscountPercent: 10,
};

describe("Backend geo-detection & Arab language helpers", () => {
  it("detects Arab countries and assigns Arabic vs English accurately", () => {
    assert.equal(ARAB_COUNTRY_CODES.size, 22);
    for (const code of ["EG", "SA", "AE", "KW", "QA", "JO", "MA", "LB", "TN"]) {
      assert.equal(isArabCountry(code), true);
      assert.equal(getLanguageForCountry(code), "ar");
    }
    for (const code of ["US", "GB", "DE", "FR", "TR", "XX", "T1", ""]) {
      assert.equal(isArabCountry(code), false);
      assert.equal(getLanguageForCountry(code), "en");
    }
  });

  it("handles dev vs production CF-IPCountry strictly", () => {
    process.env.NODE_ENV = "production";
    assert.equal(
      detectCountryFromRequest({ headers: { "x-country-code": "EG" } }),
      null
    );
    assert.equal(
      detectCountryFromRequest({ headers: { "cf-ipcountry": "de" } }),
      "DE"
    );
    assert.equal(
      detectCountryFromRequest({ headers: { "cf-ipcountry": "T1" } }),
      null
    );

    const prodUnknown = detectVisitorCurrency({ headers: { "x-country-code": "EG" } });
    assert.equal(prodUnknown.countryCode, "XX");
    assert.equal(prodUnknown.isEgypt, false);
    assert.equal(prodUnknown.detectedCurrency, "USD");
    assert.equal(prodUnknown.isArabCountry, false);
    assert.equal(prodUnknown.detectedLanguage, "en");

    const prodSaudi = detectVisitorCurrency({ headers: { "cf-ipcountry": "SA" } });
    assert.equal(prodSaudi.isEgypt, false);
    assert.equal(prodSaudi.detectedCurrency, "USD");
    assert.equal(prodSaudi.isArabCountry, true);
    assert.equal(prodSaudi.detectedLanguage, "ar");

    const prodEgypt = detectVisitorCurrency({ headers: { "cf-ipcountry": "EG" } });
    assert.equal(prodEgypt.isEgypt, true);
    assert.equal(prodEgypt.detectedCurrency, "EGP");
    assert.equal(prodEgypt.isArabCountry, true);
    assert.equal(prodEgypt.detectedLanguage, "ar");

    process.env.NODE_ENV = "development";
    const devLocal = detectVisitorCurrency({ headers: {} });
    assert.equal(devLocal.countryCode, "EG");
    assert.equal(devLocal.isEgypt, true);
    assert.equal(devLocal.detectedCurrency, "EGP");
    assert.equal(devLocal.detectedLanguage, "ar");
  });
});

describe("Visitor package projection", () => {
  it("strips usdPrice and usdOfferValue for both Egypt and International visitors", () => {
    const pkg = {
      _id: "1",
      name: "Pro",
      price: 500,
      usdPrice: 25,
      currency: "EGP",
      offerType: "fixed",
      offerValue: 400,
      usdOfferValue: 19,
    };

    const egyptView = projectPackageForVisitor(pkg, "EGP", baseSettings);
    assert.equal(egyptView.price, 500);
    assert.equal(egyptView.currency, "EGP");
    assert.equal(egyptView.offerValue, 400);
    assert.equal("usdPrice" in egyptView, false);
    assert.equal("usdOfferValue" in egyptView, false);

    const intlView = projectPackageForVisitor(pkg, "USD", baseSettings);
    assert.equal(intlView.price, 25);
    assert.equal(intlView.currency, "USD");
    assert.equal(intlView.offerValue, 19);
    assert.equal("usdPrice" in intlView, false);
    assert.equal("usdOfferValue" in intlView, false);
  });

  it("scales fixed offer proportionally when usdOfferValue is omitted", () => {
    const pkg = {
      name: "Pro",
      price: 1000,
      usdPrice: 40,
      currency: "EGP",
      offerType: "fixed",
      offerValue: 750,
    };
    const intlView = projectPackageForVisitor(pkg, "USD", baseSettings);
    assert.equal(intlView.price, 40);
    assert.equal(intlView.currency, "USD");
    assert.equal(intlView.offerValue, 30);
  });

  it("falls back to exchange rate when usdPrice is unset", () => {
    const pkg = {
      name: "Pro",
      price: 1000,
      usdPrice: null,
      currency: "EGP",
      offerType: "fixed",
      offerValue: 500,
    };
    const intlView = projectPackageForVisitor(pkg, "USD", baseSettings);
    assert.equal(intlView.price, 20);
    assert.equal(intlView.currency, "USD");
    assert.equal(intlView.offerValue, 10);
    assert.equal("usdPrice" in intlView, false);
  });
});

describe("quoteOrder regional pricing & Kashier settlement", () => {
  it("charges EGP price in Egypt, USD price directly when enabled, or USD*rate in EGP when disabled", () => {
    const pkg = {
      name: "Pro",
      price: 500,
      usdPrice: 25,
      currency: "EGP",
      allowMonthly: true,
      allowYearly: true,
      annualDiscountPercent: 20,
      offerType: "none",
      offerValue: 0,
    };

    const egypt = quoteOrder([pkg], "monthly", "EGP", baseSettings, 0);
    assert.equal(egypt.currency, "EGP");
    assert.equal(egypt.amount, 500);

    // Kashier USD disabled -> charge EGP equivalent of the $25 international price (25 * 50 = 1250 EGP)
    const intlEgpSettlement = quoteOrder([pkg], "monthly", "USD", baseSettings, 0);
    assert.equal(intlEgpSettlement.currency, "EGP");
    assert.equal(intlEgpSettlement.amount, 1250);

    // Kashier USD enabled -> charge $25 USD directly
    const intlUsdDirect = quoteOrder(
      [pkg],
      "monthly",
      "USD",
      { ...baseSettings, usdCheckoutEnabled: true },
      0
    );
    assert.equal(intlUsdDirect.currency, "USD");
    assert.equal(intlUsdDirect.amount, 25);

    // Yearly + offer on custom USD price
    const offered = {
      ...pkg,
      offerType: "percentage",
      offerValue: 20,
    };
    // 25 * 0.8 = 20; 20 * 12 * 0.8 = 192 USD
    const yearlyIntl = quoteOrder(
      [offered],
      "yearly",
      "USD",
      { ...baseSettings, usdCheckoutEnabled: true },
      0
    );
    assert.equal(yearlyIntl.amount, 192);
    assert.equal(yearlyIntl.currency, "USD");
  });

  it("applies bundle discount on top of custom USD prices", () => {
    const a = { name: "A", price: 500, usdPrice: 25, currency: "EGP", allowYearly: false };
    const b = { name: "B", price: 1000, usdPrice: 45, currency: "EGP", allowYearly: false };
    const res = quoteOrder(
      [a, b],
      "monthly",
      "USD",
      { ...baseSettings, usdCheckoutEnabled: true },
      10
    );
    assert.equal(res.currency, "USD");
    assert.equal(res.subtotal, 70);
    assert.equal(res.discountPercent, 10);
    assert.equal(res.amount, 63);
  });
});

describe("Package validation for usdPrice & usdOfferValue", () => {
  it("accepts valid usdPrice/usdOfferValue and rejects invalid usdOfferValue >= usdPrice", () => {
    const valid = createPackageSchema.parse({
      name: "Pro Plan",
      description: "Full access to formulas and tools",
      price: 500,
      usdPrice: 25,
      currency: "EGP",
      offerType: "fixed",
      offerValue: 400,
      usdOfferValue: 19,
    });
    assert.equal(valid.usdPrice, 25);
    assert.equal(valid.usdOfferValue, 19);

    assert.throws(() =>
      createPackageSchema.parse({
        name: "Pro Plan",
        description: "Full access to formulas and tools",
        price: 500,
        usdPrice: 25,
        currency: "EGP",
        offerType: "fixed",
        offerValue: 400,
        usdOfferValue: 25,
      })
    );

    assert.throws(() =>
      updatePackageSchema.parse({
        usdPrice: 20,
        offerType: "fixed",
        usdOfferValue: 30,
      })
    );
  });
});
