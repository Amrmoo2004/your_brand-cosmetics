import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";

const { memoryCache } = await import("../dist/utilites/cache/memoryCache.js");
const { getMailTransporter } = await import("../dist/utilites/emails/nodemailer.js");
const { templateMatchesGlobalScope } = await import(
  "../dist/services/autoValidation.service.js"
);
const { calculateBatchWeights } = await import(
  "../dist/services/batchCalculation.service.js"
);

beforeEach(() => {
  memoryCache.clear();
});

describe("MemoryCache singleflight (getOrSet)", () => {
  it("deduplicates concurrent calls so the loader runs exactly once", async () => {
    let calls = 0;
    const loader = async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 25));
      return { value: "fresh-data" };
    };

    const results = await Promise.all(
      Array.from({ length: 10 }, () => memoryCache.getOrSet("singleflight:k1", loader, 5000))
    );

    assert.equal(calls, 1);
    for (const r of results) {
      assert.deepEqual(r, { value: "fresh-data" });
    }
    assert.deepEqual(memoryCache.get("singleflight:k1"), { value: "fresh-data" });
  });

  it("does not populate stale cache when invalidated mid-flight", async () => {
    let resolveLoader;
    const pending = memoryCache.getOrSet(
      "items:list",
      () =>
        new Promise((resolve) => {
          resolveLoader = resolve;
        }),
      5000
    );

    memoryCache.invalidatePrefix("items:");
    resolveLoader(["stale"]);
    const result = await pending;

    assert.deepEqual(result, ["stale"]);
    assert.equal(memoryCache.get("items:list"), undefined);
  });
});

describe("Nodemailer pooled singleton transporter", () => {
  it("reuses the exact same pooled transporter instance across calls", () => {
    const t1 = getMailTransporter();
    const t2 = getMailTransporter();
    assert.strictEqual(t1, t2);
  });
});

describe("Core formulation engines", () => {
  it("matches global rule scopes accurately", () => {
    assert.equal(
      templateMatchesGlobalScope({ category: "Skincare", formulaType: "O/W Emulsion" }, "ALL"),
      true
    );
    assert.equal(
      templateMatchesGlobalScope(
        { category: "Skincare", formulaType: "O/W Cream", templateName: "Daily Moisturizer" },
        "EMULSION"
      ),
      true
    );
    assert.equal(
      templateMatchesGlobalScope(
        { category: "Skincare", formulaType: "Balm", templateName: "Lip Balm" },
        "ANHYDROUS"
      ),
      true
    );
  });

  it("calculates batch weights accurately across units", () => {
    const res = calculateBatchWeights({
      batchSizeValue: 2,
      batchSizeUnit: "kg",
      phases: [
        {
          phaseName: "Phase A",
          ingredients: [
            { ingredientId: "1", targetPercentage: 80, calculatedWeight: 0 },
            { ingredientId: "2", targetPercentage: 20, calculatedWeight: 0 },
          ],
        },
      ],
    });
    assert.equal(res.totalBatchWeight, 2);
    assert.equal(res.phases[0].subtotal, 2);
    assert.equal(res.phases[0].ingredients[0].calculatedWeight, 1.6);
    assert.equal(res.phases[0].ingredients[1].calculatedWeight, 0.4);
  });
});
