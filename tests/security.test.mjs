import { describe, it } from "node:test";
import assert from "node:assert/strict";

process.env.JWT_SECRET = process.env.JWT_SECRET || "unit-test-jwt-secret-key-32-chars-min";
process.env.JWT_REFRESH_SECRET =
  process.env.JWT_REFRESH_SECRET || "unit-test-refresh-secret-key-32-chars";

const {
  generateAccessToken,
  generateRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
} = await import("../dist/utilites/token/token.js");
const { restrictTo } = await import("../dist/middlewares/auth.middleware.js");
const { sanitizePayload, isSafeHttpUrl } = await import(
  "../dist/utilites/security/inputGuards.js"
);
const {
  createUnsubscribeToken,
  verifyUnsubscribeToken,
  buildUnsubscribeUrl,
} = await import("../dist/utilites/emails/unsubscribeToken.js");
const { newBlogEmailTemplate } = await import(
  "../dist/utilites/emails/emailTemplate.js"
);

describe("JWT token isolation", () => {
  it("verifies access tokens and rejects refresh tokens as access tokens", () => {
    const access = generateAccessToken({ id: "u1", role: "admin" });
    const refresh = generateRefreshToken({ id: "u1", role: "admin" });

    const decodedAccess = verifyAccessToken(access);
    assert.equal(decodedAccess.id, "u1");
    assert.equal(decodedAccess.type, "access");

    const decodedRefresh = verifyRefreshToken(refresh);
    assert.equal(decodedRefresh.id, "u1");
    assert.equal(decodedRefresh.type, "refresh");

    assert.throws(() => verifyAccessToken(refresh));
    assert.throws(() => verifyRefreshToken(access));
    assert.throws(() => verifyAccessToken(`${access}tampered`));
  });
});

describe("RBAC restrictTo middleware", () => {
  it("allows admin user when admin role is required", () => {
    const middleware = restrictTo("admin");
    let nextArg = "NOT_CALLED";
    middleware({ user: { role: "admin" } }, {}, (err) => {
      nextArg = err;
    });
    assert.equal(nextArg, undefined);
  });

  it("blocks regular user with 403 error", () => {
    const middleware = restrictTo("admin");
    let nextErr = null;
    middleware({ user: { role: "user" } }, {}, (err) => {
      nextErr = err;
    });
    assert.ok(nextErr);
    assert.equal(nextErr.statusCode, 403);
  });

  it("blocks unauthenticated request (missing req.user) with 403 error", () => {
    const middleware = restrictTo("admin");
    let nextErr = null;
    middleware({}, {}, (err) => {
      nextErr = err;
    });
    assert.ok(nextErr);
    assert.equal(nextErr.statusCode, 403);
  });
});

describe("Input sanitization & URL guards", () => {
  it("strips NoSQL operators and prototype pollution keys recursively", () => {
    const payload = JSON.parse(
      '{"email":"a@b.com","$gt":"","nested":{"$ne":1,"__proto__":{"admin":true},"ok":"yes","a.b":"bad"}}'
    );
    sanitizePayload(payload);

    assert.equal(payload.email, "a@b.com");
    assert.equal("$gt" in payload, false);
    assert.equal("$ne" in payload.nested, false);
    assert.equal("a.b" in payload.nested, false);
    assert.equal(Object.prototype.hasOwnProperty.call(payload.nested, "__proto__"), false);
    assert.equal(payload.nested.ok, "yes");
  });

  it("blocks javascript: and data: URLs while allowing safe https URLs", () => {
    assert.equal(isSafeHttpUrl("https://yourbrandformulator.com/blog"), true);
    assert.equal(isSafeHttpUrl("javascript:alert(1)"), false);
    assert.equal(isSafeHttpUrl("data:text/html,<script>alert(1)</script>"), false);
  });
});

describe("Signed email unsubscribe tokens & blog email template", () => {
  it("generates and verifies HMAC unsubscribe tokens safely", () => {
    const token = createUnsubscribeToken("User@Example.com");
    assert.equal(verifyUnsubscribeToken("user@example.com", token), true);
    assert.equal(verifyUnsubscribeToken("other@example.com", token), false);
    assert.equal(verifyUnsubscribeToken("user@example.com", "forged-token"), false);

    const url = buildUnsubscribeUrl("user@example.com");
    assert.ok(url.includes("/api/newsletter/unsubscribe?email=user%40example.com&token="));
  });

  it("escapes XSS payloads in blog email template and blocks non-HTTPS covers", () => {
    const html = newBlogEmailTemplate({
      title: `<script>alert("xss")</script> Vitamin C`,
      excerpt: `<b>Bold</b> serum guide`,
      category: "Actives",
      authorName: "Dr. Lab",
      articleUrl: "https://yourbrandformulator.com/dashboard/article/vit-c",
      coverImageUrl: "javascript:alert(1)",
      unsubscribeUrl: "https://api.yourbrandformulator.com/api/newsletter/unsubscribe?email=a&token=b",
    });

    assert.equal(html.includes("<script>"), false);
    assert.ok(html.includes("&lt;script&gt;"));
    assert.equal(html.includes("javascript:alert(1)"), false);
    assert.ok(html.includes("Unsubscribe from article emails"));
  });
});
