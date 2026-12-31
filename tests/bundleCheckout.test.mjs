import { describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";

process.env.KASHIER_API_KEY = process.env.KASHIER_API_KEY || "unit-test-kashier-api-key";
process.env.KASHIER_SECRET_KEY = process.env.KASHIER_SECRET_KEY || "unit-test-kashier-secret-key";

const { createCheckoutSchema, updatePaymentSettingsSchema } = await import(
  "../dist/modules/payment/payment.validation.js"
);
const { getActiveBundleDiscount } = await import(
  "../dist/utilites/currency/currency.js"
);
const { quoteOrder } = await import(
  "../dist/modules/payment/payment.services.js"
);
const { verifyKashierWebhook } = await import(
  "../dist/utilites/kashier/kashier.js"
);
const { invoiceEmailTemplate } = await import(
  "../dist/utilites/emails/emailTemplate.js"
);

const id1 = "507f1f77bcf86cd799439011";
const id2 = "507f1f77bcf86cd799439012";
const baseSettings = {
  usdExchangeRate: 50,
  autoDetectCurrency: true,
  usdCheckoutEnabled: false,
  bundleDiscountEnabled: true,
  bundleDiscountPercent: 20,
};

describe("Bundle checkout & settings validation", () => {
  it("accepts single packageId and multi-package packageIds", () => {
    const single = createCheckoutSchema.parse({ packageId: id1 });
    assert.equal(single.packageId, id1);
    assert.equal(single.billingCycle, "monthly");

    const bundle = createCheckoutSchema.parse({
      packageIds: [id1, id2],
      billingCycle: "yearly",
      currency: "EGP",
    });
    assert.deepEqual(bundle.packageIds, [id1, id2]);
    assert.equal(bundle.billingCycle, "yearly");
  });

  it("rejects checkout with neither packageId nor packageIds, or invalid ObjectIds", () => {
    assert.throws(() => createCheckoutSchema.parse({ billingCycle: "monthly" }));
    assert.throws(() => createCheckoutSchema.parse({ packageIds: [] }));
    assert.throws(() => createCheckoutSchema.parse({ packageIds: ["not-an-id"] }));
  });

  it("validates bundle discount settings cleanly", () => {
    const enabled = updatePaymentSettingsSchema.parse({
      bundleDiscountEnabled: true,
      bundleDiscountPercent: 15,
    });
    assert.equal(enabled.bundleDiscountEnabled, true);
    assert.equal(enabled.bundleDiscountPercent, 15);

    const disabled = updatePaymentSettingsSchema.parse({
      bundleDiscountEnabled: false,
      bundleDiscountPercent: 0,
    });
    assert.equal(disabled.bundleDiscountEnabled, false);

    assert.throws(() =>
      updatePaymentSettingsSchema.parse({
        bundleDiscountEnabled: true,
        bundleDiscountPercent: 0,
      })
    );
    assert.throws(() =>
      updatePaymentSettingsSchema.parse({
        bundleDiscountEnabled: true,
        bundleDiscountPercent: 100,
      })
    );
  });

  it("returns 0 discount when bundle offer is disabled", () => {
    assert.equal(
      getActiveBundleDiscount({
        usdExchangeRate: 50,
        autoDetectCurrency: true,
        usdCheckoutEnabled: false,
        bundleDiscountEnabled: false,
        bundleDiscountPercent: 20,
      }),
      0
    );
    assert.equal(
      getActiveBundleDiscount({
        usdExchangeRate: 50,
        autoDetectCurrency: true,
        usdCheckoutEnabled: false,
        bundleDiscountEnabled: true,
        bundleDiscountPercent: 15,
      }),
      15
    );
  });

  it("computes bundle pricing server-side and blocks abuse edge cases", () => {
    const pkgA = { name: "A", price: 1000, currency: "EGP", allowYearly: false };
    const pkgB = { name: "B", price: 500, currency: "EGP", allowYearly: false };

    // Single package never gets bundle discount even if a discount percent is passed
    const single = quoteOrder([pkgA], "monthly", "EGP", baseSettings, 20);
    assert.equal(single.discountPercent, 0);
    assert.equal(single.amount, 1000);

    // Two packages get the exact bundle discount on combined subtotal
    const bundle = quoteOrder([pkgA, pkgB], "monthly", "EGP", baseSettings, 20);
    assert.equal(bundle.subtotal, 1500);
    assert.equal(bundle.discountPercent, 20);
    assert.equal(bundle.amount, 1200);

    // Free package cannot be smuggled into a bundle to unlock discount on a paid package
    assert.throws(() =>
      quoteOrder([pkgA, { name: "Free", price: 0, currency: "EGP" }], "monthly", "EGP", baseSettings, 20)
    );

    // Mixed billing cycles rejected
    assert.throws(() =>
      quoteOrder([pkgA, { name: "Yearly", price: 800, currency: "EGP", allowMonthly: false }], "monthly", "EGP", baseSettings, 20)
    );

    // Clamped at 99% max even if called with 100+
    const clamped = quoteOrder([pkgA, pkgB], "monthly", "EGP", baseSettings, 150);
    assert.equal(clamped.discountPercent, 99);
    assert.equal(clamped.amount, 15);
  });

  it("rejects Kashier webhooks with empty signatureKeys or unsigned merchantOrderId", () => {
    const emptySig = crypto
      .createHmac("sha256", process.env.KASHIER_API_KEY)
      .update("")
      .digest("hex");
    assert.equal(
      verifyKashierWebhook({ data: { signatureKeys: [], merchantOrderId: "ORD-1" } }, emptySig),
      false
    );

    const unsignedOrderSig = crypto
      .createHmac("sha256", process.env.KASHIER_API_KEY)
      .update("status=SUCCESS")
      .digest("hex");
    assert.equal(
      verifyKashierWebhook(
        { data: { signatureKeys: ["status"], status: "SUCCESS", merchantOrderId: "ORD-TAMPERED" } },
        unsignedOrderSig
      ),
      false
    );
  });

  it("escapes HTML injection payloads in invoice emails", () => {
    const html = invoiceEmailTemplate({
      customerName: '<script>alert(1)</script><a href="https://evil.test">Click</a>',
      customerEmail: "user@example.com",
      orderId: "ORD-<img src=x>",
      transactionId: "TX-<b>1</b>",
      packageName: 'Cosmetics + <svg onload="alert(1)">',
      amount: 1200,
      currency: "EGP",
      paymentMethod: "Card",
      paidAt: new Date("2026-01-01T00:00:00Z"),
      subscriptionEndDate: new Date("2026-02-01T00:00:00Z"),
    });

    assert.ok(!html.includes("<script>"));
    assert.ok(!html.includes("<svg "));
    assert.ok(!html.includes("<img "));
    assert.ok(!html.includes('href="https://evil.test"'));
    assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  });
});
