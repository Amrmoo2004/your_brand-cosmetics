import { Router } from "express";
import { paymentService } from "./payment.services.js";
import { validation } from "../../middlewares/validaition.js";
import * as validations from "./payment.validation.js";
import { protect, restrictTo } from "../../middlewares/auth.middleware.js";

const router = Router();

// ── Public Currency Context (auto-detects visitor country via Cloudflare CF-IPCountry) ──
router.get("/currency-context", paymentService.getCurrencyContext);

// ── Admin Payment Settings (USD exchange rate & multi-currency toggle) ───
router.patch(
  "/settings",
  protect,
  restrictTo("admin"),
  validation({ body: validations.updatePaymentSettingsSchema }),
  paymentService.updatePaymentSettings
);

// ── Protected Routes (require authentication) ─────────────────────────────

// Create checkout session — user must be logged in
router.post(
  "/checkout",
  protect,
  validation({ body: validations.createCheckoutSchema }),
  paymentService.createCheckout
);

// Verify & activate order immediately when Kashier redirects browser back
router.post(
  "/verify-redirect",
  protect,
  paymentService.verifyRedirect
);

// Renew subscription using saved card token
router.post(
  "/renew",
  protect,
  paymentService.renewWithToken
);

// Get subscription status (plan, expiry, saved card info)
router.get(
  "/subscription",
  protect,
  paymentService.getSubscriptionStatus
);

// Get my orders history
router.get(
  "/orders",
  protect,
  paymentService.getMyOrders
);

// Get a specific order by ID
router.get(
  "/orders/:orderId",
  protect,
  paymentService.getOrderById
);

// ── Webhook Route (NO auth — Kashier calls this server-to-server) ──────────
router.post(
  "/webhook",
  paymentService.handleWebhook
);

export default router;
