import crypto from "crypto";

const cleanEnv = (value: string | undefined): string =>
  (value || "").replace(/[\r\n\s"']/g, "");

/** Constant-time hex comparison (safe against length mismatch / malformed input). */
export function safeHexEqual(a: string, b: string): boolean {
  try {
    const bufA = Buffer.from(String(a).toLowerCase(), "hex");
    const bufB = Buffer.from(String(b).toLowerCase(), "hex");
    if (bufA.length === 0 || bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
}

export const generateKashierHash = (
  data: {
    merchantId: string;
    orderId: string;
    amount: string;
    currency: string;
  },
  apiKey: string
): string => {
  const hashString = `/?payment=${data.merchantId}.${data.orderId}.${data.amount}.${data.currency}`;
  return crypto
    .createHmac("sha256", apiKey.trim())
    .update(hashString)
    .digest("hex");
};

/**
 * Verifies the `signature` query parameter Kashier appends when it redirects
 * the customer's browser back to `merchantRedirect`.
 *
 * The signature is an HMAC-SHA256 (hex) of the redirect query string, keyed with
 * the Payment API Key. `signature` and `mode` are excluded. Two documented
 * constructions exist, so both are tried (an attacker cannot forge either one
 * without the key):
 *   1. every received parameter, in received order, as `k=v` joined by `&`
 *   2. the fixed field list (paymentStatus, cardDataToken, maskedCard,
 *      merchantOrderId, orderId, cardBrand, orderReference, transactionId,
 *      amount, currency) with the literal `null` for missing values
 */
export function verifyKashierRedirectSignature(
  query: Record<string, unknown>,
  signature: string
): boolean {
  const apiKey = cleanEnv(process.env.KASHIER_API_KEY);
  const secretKey = cleanEnv(process.env.KASHIER_SECRET_KEY);
  const keys = [apiKey, secretKey].filter(Boolean);
  if (keys.length === 0 || !signature || !query || typeof query !== "object") return false;

  const candidates: string[] = [];

  // 1. Received order, all params except signature & mode (unencoded and URL-encoded)
  const received: string[] = [];
  const receivedEncoded: string[] = [];
  for (const [key, value] of Object.entries(query)) {
    if (key === "signature" || key === "mode") continue;
    if (value === undefined || value === null) continue;
    received.push(`${key}=${value}`);
    receivedEncoded.push(`${key}=${encodeURIComponent(String(value))}`);
  }
  candidates.push(received.join("&"), `&${received.join("&")}`, receivedEncoded.join("&"));

  // 2. Fixed field list (key=value joined by "&", and value-only joined by ".")
  const fixedFields = [
    "paymentStatus",
    "cardDataToken",
    "maskedCard",
    "merchantOrderId",
    "orderId",
    "cardBrand",
    "orderReference",
    "transactionId",
    "amount",
    "currency",
  ];
  candidates.push(
    fixedFields
      .map((f) => {
        const v = query[f];
        return `${f}=${v === undefined || v === null || v === "" ? "null" : v}`;
      })
      .join("&"),
    fixedFields
      .map((f) => {
        const v = query[f];
        return `${v === undefined || v === null || v === "" ? "null" : v}`;
      })
      .join(".")
  );

  const expandedKeys = new Set<string>(keys);
  for (const k of keys) {
    if (k.includes("$")) {
      for (const part of k.split("$").filter(Boolean)) {
        expandedKeys.add(part);
      }
    }
  }

  for (const k of expandedKeys) {
    for (const str of candidates) {
      const expected = crypto.createHmac("sha256", k).update(str).digest("hex");
      if (safeHexEqual(expected, signature)) {
        return true;
      }
    }
  }

  console.error(
    `[Kashier Redirect] Signature mismatch. Query keys received: ${Object.keys(query).join(",")}`
  );
  return false;
}

export function verifyKashierWebhook(payload: any, signature: string): boolean {
  try {
    const key1 = cleanEnv(process.env.KASHIER_SECRET_KEY);
    const key2 = cleanEnv(process.env.KASHIER_API_KEY);

    if (!signature) return false;

    const data = payload?.data;
    if (
      !data ||
      !Array.isArray(data.signatureKeys) ||
      data.signatureKeys.length === 0 ||
      !data.signatureKeys.includes("merchantOrderId")
    ) {
      return false;
    }

    const orderings: string[][] = [
      data.signatureKeys as string[],
      [...(data.signatureKeys as string[])].sort(),
    ];

    const stringsToTest: string[] = [];
    for (const keys of orderings) {
      const unencoded = keys.map((k) => `${k}=${data[k]}`).join("&");
      const encoded = keys
        .map((k) => `${k}=${encodeURIComponent(String(data[k]))}`)
        .join("&");
      const valuesOnly = keys.map((k) => String(data[k] ?? "")).join("");
      stringsToTest.push(unencoded, encoded, `?${unencoded}`, `?${encoded}`, valuesOnly);
    }

    const webhookUrls = [
      process.env.KASHIER_WEBHOOK_URL,
      "https://api.yourbrandformulator.com/api/webhooks/kashier",
      "https://api.yourbrandformulator.com/api/payments/webhook",
    ].filter(Boolean) as string[];
    const baseQuery = orderings[0]!.map((k) => `${k}=${data[k]}`).join("&");
    for (const url of webhookUrls) {
      stringsToTest.push(`${url}?${baseQuery}`);
    }

    const keysToTest: string[] = [key2, key1];
    if (key1.includes("$")) {
      const parts = key1.split("$");
      if (parts[0]) keysToTest.push(parts[0]);
      if (parts[1]) keysToTest.push(parts[1]);
    }

    for (const key of keysToTest) {
      if (!key) continue;
      for (const str of stringsToTest) {
        const hash = crypto.createHmac("sha256", key).update(str).digest("hex");
        if (safeHexEqual(hash, signature)) {
          return true;
        }
      }
    }

    console.error(
      "[Kashier Webhook] Signature did not match any known construction. " +
        "Check that KASHIER_API_KEY in .env is the Payment API Key of the SAME mode (test/live) that sent this webhook."
    );
    return false;
  } catch (error) {
    console.error("[Kashier] Error verifying webhook signature:", error);
    return false;
  }
}
