import crypto from "crypto";
import { z } from "zod";

const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Recursively strips NoSQL operator keys ($ / .) and Prototype Pollution keys
 * (__proto__, constructor, prototype), while capping object nesting depth to
 * prevent stack-overflow DoS on deeply nested JSON uploads.
 */
export function sanitizePayload(obj: any, depth = 0, maxDepth = 16): void {
  if (!obj || typeof obj !== "object") return;

  if (depth >= maxDepth) {
    if (Array.isArray(obj)) {
      obj.length = 0;
    } else {
      for (const k of Object.keys(obj)) {
        delete obj[k];
      }
    }
    return;
  }

  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i++) {
      sanitizePayload(obj[i], depth + 1, maxDepth);
    }
    return;
  }

  for (const key of Object.keys(obj)) {
    if (DANGEROUS_KEYS.has(key) || key.startsWith("$") || key.includes(".")) {
      delete obj[key];
      continue;
    }
    sanitizePayload(obj[key], depth + 1, maxDepth);
  }
}

/**
 * Validates that a string is a strictly safe HTTP/HTTPS URL (blocks javascript:,
 * vbscript:, data:, file:, blob:, and malformed control characters).
 */
export function isSafeHttpUrl(raw: string): boolean {
  const trimmed = String(raw || "").trim();
  if (!trimmed || trimmed.length > 2048) return false;
  if (/[\u0000-\u001F\u007F]/.test(trimmed)) return false;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return false;
    }
    return Boolean(parsed.hostname && parsed.hostname.includes(".") || parsed.hostname === "localhost");
  } catch {
    return false;
  }
}

/**
 * Normalizes a user-entered website URL (e.g. "example.com" -> "https://example.com")
 * while strictly rejecting any non-HTTP(S) protocol like javascript: or data:.
 */
export function normalizeAndValidateHttpUrl(raw: string): string | null {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) && !/^https?:\/\//i.test(trimmed)) {
    return null;
  }
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  return isSafeHttpUrl(candidate) ? candidate : null;
}

/**
 * Verifies magic bytes of decoded base64 image header to prevent disguised files,
 * HTML/JS polyglots, or SVG XSS renamed to .jpg/.png.
 */
function hasValidRasterMagicBytes(mime: string, base64Data: string): boolean {
  // Decode first 24 base64 chars -> 18 raw bytes (enough for JPEG, PNG, and WebP headers)
  const sample = base64Data.slice(0, 24);
  if (sample.length < 16) return false;
  let buf: Buffer;
  try {
    buf = Buffer.from(sample, "base64");
  } catch {
    return false;
  }
  if (buf.length < 12) return false;

  if (mime === "image/jpeg" || mime === "image/jpg") {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mime === "image/png") {
    return (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (mime === "image/webp") {
    const riff = buf.subarray(0, 4).toString("ascii");
    const webp = buf.subarray(8, 12).toString("ascii");
    return riff === "RIFF" && webp === "WEBP";
  }
  return false;
}

const RASTER_DATA_URI_RE =
  /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/;

/**
 * Validates an image field (avatar, blog cover, gallery image, supplier logo):
 * - Allows empty string ""
 * - Allows safe relative asset path "/assets/..." (no "//" or "..")
 * - Allows safe HTTP(S) image URLs
 * - Allows ONLY raster Base64 data URIs (JPEG, PNG, WebP) whose binary magic bytes
 *   match the declared MIME type and whose decoded size is <= maxBytes.
 * - Explicitly BLOCKS image/svg+xml, text/html, javascript:, and disguised executables.
 */
export function isSafeRasterImageSource(raw: string, maxBytes = 1_500_000): boolean {
  const trimmed = String(raw || "").trim();
  if (trimmed === "") return true;

  // Safe local static path
  if (trimmed.startsWith("/") && !trimmed.startsWith("//") && !trimmed.includes("..")) {
    return trimmed.length <= 500 && !/[\u0000-\u001F<>"]/i.test(trimmed);
  }

  // Safe external URL
  if (/^https?:\/\//i.test(trimmed)) {
    return isSafeHttpUrl(trimmed);
  }

  // Raster Data URI check
  if (trimmed.startsWith("data:")) {
    const match = trimmed.match(RASTER_DATA_URI_RE);
    if (!match || !match[1] || !match[2]) {
      return false;
    }
    const mime = match[1].toLowerCase();
    const b64 = match[2];
    const approxBytes = Math.floor((b64.length * 3) / 4);
    if (approxBytes < 32 || approxBytes > maxBytes) {
      return false;
    }
    return hasValidRasterMagicBytes(mime, b64);
  }

  return false;
}

/**
 * Checks markdown article content for dangerous embedded URLs (javascript:, vbscript:, data:text/html, data:image/svg+xml).
 */
export function hasUnsafeEmbeddedMarkdownUrls(content: string): boolean {
  if (!content) return false;
  return /!\[[^\]]*\]\(\s*(?:javascript:|vbscript:|data:(?!image\/(?:jpeg|jpg|png|webp);base64,))/i.test(
    content
  ) || /\[[^\]]*\]\(\s*(?:javascript:|vbscript:|data:)/i.test(content);
}

export const zodSafeOptionalHttpUrl = (maxLen = 300) =>
  z
    .string()
    .trim()
    .max(maxLen, `URL must not exceed ${maxLen} characters`)
    .optional()
    .transform((v, ctx) => {
      if (!v || v.length === 0) return undefined;
      const normalized = normalizeAndValidateHttpUrl(v);
      if (!normalized) {
        ctx.addIssue({
          code: "custom",
          message: "URL must be a valid http:// or https:// web address",
        });
        return z.NEVER;
      }
      return normalized;
    });

export const zodSafeRasterImage = (maxBytes = 1_500_000) =>
  z
    .string()
    .trim()
    .max(Math.ceil((maxBytes * 4) / 3) + 128, "Image file exceeds maximum allowed size")
    .refine((val) => isSafeRasterImageSource(val, maxBytes), {
      message:
        "Invalid image format or unsafe source. Only valid JPEG, PNG, or WebP images (or HTTPS URLs) are permitted; SVG and non-image files are blocked.",
    });

/**
 * Constant-time string comparison (hashes both inputs with SHA-256 first so length leaks are avoided).
 */
export function safeStringEqual(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
  const digestA = crypto.createHash("sha256").update(a).digest();
  const digestB = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(digestA, digestB);
}
