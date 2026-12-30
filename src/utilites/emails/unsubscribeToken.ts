import crypto from "crypto";

const getUnsubscribeSecret = (): string => {
  const secret = process.env.UNSUBSCRIBE_SECRET || process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("UNSUBSCRIBE_SECRET or JWT_SECRET must be defined");
  }
  return `${secret}:email_unsubscribe_v1`;
};

export function createUnsubscribeToken(email: string): string {
  const normalized = String(email || "").trim().toLowerCase();
  return crypto
    .createHmac("sha256", getUnsubscribeSecret())
    .update(normalized)
    .digest("hex");
}

export function verifyUnsubscribeToken(email: string, token: string): boolean {
  const normalized = String(email || "").trim().toLowerCase();
  const provided = String(token || "").trim();
  if (!normalized || !provided) return false;

  const expected = createUnsubscribeToken(normalized);
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(provided, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function buildUnsubscribeUrl(email: string): string {
  const normalized = String(email || "").trim().toLowerCase();
  const apiBase = (
    process.env.API_PUBLIC_URL || "https://api.yourbrandformulator.com"
  ).replace(/\/$/, "");
  const token = createUnsubscribeToken(normalized);
  return `${apiBase}/api/newsletter/unsubscribe?email=${encodeURIComponent(normalized)}&token=${encodeURIComponent(token)}`;
}
