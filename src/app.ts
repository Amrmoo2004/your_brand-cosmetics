import express, { Request, Response, NextFunction } from "express";
import { ZodError } from "zod";
import cors from "cors";
import helmet from "helmet";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import dotenv from "dotenv";
import compression from "compression";
import authRouter from "./modules/auth/auth.controller.js";
import categoryRouter from "./modules/ingredientCategory/ingredientCategory.controller.js";
import ingredientRouter from "./modules/ingredient/ingredient.controller.js";
import phaseRouter from "./modules/phase/phase.controller.js";
import formulaRouter from "./modules/formula/formula.controller.js";
import mbrRouter from "./modules/mbr/mbr.controller.js";
import packageRouter from "./modules/subscriptionPackage/subscriptionPackage.controller.js";
import templateRouter from "./modules/formulaTemplate/formulaTemplate.controller.js";
import paymentRouter from "./modules/payment/payment.controller.js";
import analyticsRouter from "./modules/analytics/analytics.controller.js";
import blogRouter from "./modules/blog/blog.controller.js";
import contactRouter from "./modules/contact/contact.controller.js";
import supplierRouter from "./modules/supplier/supplier.controller.js";
import globalRuleRouter from "./modules/globalRule/globalRule.controller.js";
import { blogService } from "./modules/blog/blog.services.js";
import { paymentService } from "./modules/payment/payment.services.js";
import { startSubscriptionCron } from "./services/subscriptionCron.js";
import { sanitizePayload } from "./utilites/security/inputGuards.js";
import { ApplicationException } from "./utilites/response/response.js";
import { MongoRateLimitStore } from "./utilites/security/rateLimitStore.js";
import swaggerUi from "swagger-ui-express";
import fs from "fs";

export const bootstrap = async (): Promise<express.Application> => {
    dotenv.config();
    const isProd = process.env.NODE_ENV === "production";

    const app: express.Application = express();
    app.disable("x-powered-by");
    app.set("trust proxy", 1);

    const configuredOrigins = (process.env.CORS_ORIGIN || "")
        .split(",")
        .map((o) => o.trim().replace(/\/$/, ""))
        .filter(Boolean);

    const allowedOrigins =
        isProd && (configuredOrigins.length === 0 || configuredOrigins.includes("*"))
            ? ["https://yourbrandformulator.com", "https://www.yourbrandformulator.com"]
            : configuredOrigins;

    const isOriginAllowed = (origin: string): boolean => {
        if (allowedOrigins.length === 0 || (!isProd && allowedOrigins.includes("*"))) {
            return true;
        }
        const normalized = origin.replace(/\/$/, "");
        return allowedOrigins.includes(normalized);
    };

    const corsOptions: cors.CorsOptions = {
        origin: (origin, callback) => {
            // Allow requests with no Origin (e.g. Kashier webhooks, curl, healthchecks)
            if (!origin) return callback(null, true);
            if (isOriginAllowed(origin)) {
                return callback(null, true);
            }
            return callback(new ApplicationException(`CORS blocked for origin: ${origin}`, 403));
        },
        methods: "GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS",
        allowedHeaders: ["Content-Type", "Authorization"],
        credentials: true,
        optionsSuccessStatus: 204,
    };
    app.use(cors(corsOptions));

    app.use(
        helmet({
            crossOriginResourcePolicy: { policy: "cross-origin" },
            contentSecurityPolicy: false,
            hsts: isProd
                ? { maxAge: 31536000, includeSubDomains: true, preload: true }
                : false,
            referrerPolicy: { policy: "no-referrer" },
        })
    );

    app.use(compression());

    // ── Rate Limiters ─────────────────────────────────────────────────────────────
    // Resolve real visitor IP behind Cloudflare + Nginx (with IPv6 subnet normalization)
    const getClientIpKey = (req: Request): string => {
        const cfIp = String(req.headers["cf-connecting-ip"] || "").trim();
        const rawIp = cfIp || req.ip || req.socket?.remoteAddress || "127.0.0.1";
        return ipKeyGenerator(rawIp);
    };

    // Global: 1000 requests per 15 minutes per IP (in-memory for speed; Cloudflare covers volumetric DoS)
    const globalLimiter = rateLimit({
        windowMs: 15 * 60 * 1000,
        max: 1000,
        keyGenerator: getClientIpKey,
        standardHeaders: true,
        legacyHeaders: false,
        skip: (req) => req.method === "OPTIONS" || req.path === "/health",
        message: { success: false, message: "Too many requests, please try again later." },
    });
    app.use(globalLimiter);

    // Sensitive limiters below persist in MongoDB so counters survive container restarts.
    // passOnStoreError: never lock users out if the DB is briefly unreachable.
    const authLimiter = rateLimit({
        windowMs: 15 * 60 * 1000,
        max: 30,
        keyGenerator: getClientIpKey,
        store: new MongoRateLimitStore("auth"),
        passOnStoreError: true,
        standardHeaders: true,
        legacyHeaders: false,
        skip: (req) => req.method === "OPTIONS" || req.path === "/me" || req.path === "/refresh",
        message: { success: false, message: "Too many authentication attempts, please try again later." },
    });
    app.use("/auth", authLimiter);

    const strictOtpLimiter = rateLimit({
        windowMs: 15 * 60 * 1000,
        max: 10,
        keyGenerator: getClientIpKey,
        store: new MongoRateLimitStore("otp"),
        passOnStoreError: true,
        standardHeaders: true,
        legacyHeaders: false,
        skip: (req) => req.method === "OPTIONS",
        message: { success: false, message: "Too many OTP or password reset attempts. Please wait 15 minutes." },
    });
    app.use("/auth/forgot-password", strictOtpLimiter);
    app.use("/auth/verify-reset-otp", strictOtpLimiter);
    app.use("/auth/reset-password", strictOtpLimiter);
    app.use("/auth/verify-email", strictOtpLimiter);

    const publicSubmissionLimiter = rateLimit({
        windowMs: 15 * 60 * 1000,
        max: 12,
        keyGenerator: getClientIpKey,
        store: new MongoRateLimitStore("public"),
        passOnStoreError: true,
        standardHeaders: true,
        legacyHeaders: false,
        skip: (req) => req.method !== "POST",
        message: { success: false, message: "Too many submissions from this IP, please try again later." },
    });
    app.use("/api/contact", publicSubmissionLimiter);
    app.use("/api/suppliers/apply", publicSubmissionLimiter);
    app.use("/api/newsletter/subscribe", publicSubmissionLimiter);

    const paymentActionLimiter = rateLimit({
        windowMs: 15 * 60 * 1000,
        max: 30,
        keyGenerator: getClientIpKey,
        store: new MongoRateLimitStore("payment"),
        passOnStoreError: true,
        standardHeaders: true,
        legacyHeaders: false,
        skip: (req) => req.method === "OPTIONS",
        message: { success: false, message: "Too many payment attempts. Please wait a few minutes and try again." },
    });
    app.use("/api/payments/checkout", paymentActionLimiter);
    app.use("/api/payments/verify-redirect", paymentActionLimiter);
    app.use("/api/payments/renew", paymentActionLimiter);

    // ── Body Parsers (Scoped Limits) & NoSQL / Prototype Pollution Sanitizer ─────
    const adminUploadJsonParser = express.json({ limit: "6mb" });
    app.use("/api/blogs", adminUploadJsonParser);
    app.use("/api/templates/import-json", adminUploadJsonParser);

    app.use(
        express.json({
            limit: "1mb",
            verify: (req: any, _res, buf) => {
                req.rawBody = buf;
            },
        })
    );
    app.use(express.urlencoded({ extended: true, limit: "1mb" }));

    // CSRF Origin guard for state-changing cookie-authenticated requests
    app.use((req: Request, res: Response, next: NextFunction) => {
        if (
            req.method === "GET" ||
            req.method === "HEAD" ||
            req.method === "OPTIONS" ||
            req.path === "/api/webhooks/kashier" ||
            req.path === "/api/payments/webhook"
        ) {
            return next();
        }
        const hasAuthCookie =
            typeof req.headers.cookie === "string" &&
            (req.headers.cookie.includes("ybc_access=") || req.headers.cookie.includes("ybc_refresh="));
        if (hasAuthCookie) {
            let sourceOrigin = req.headers.origin;
            if (!sourceOrigin && typeof req.headers.referer === "string") {
                try {
                    sourceOrigin = new URL(req.headers.referer).origin;
                } catch {
                    sourceOrigin = "";
                }
            }
            if (sourceOrigin && !isOriginAllowed(sourceOrigin)) {
                res.status(403).json({ err_message: "Cross-origin state-changing request blocked" });
                return;
            }
        }
        next();
    });

    app.use((req: Request, _res: Response, next: NextFunction) => {
        // Keep Kashier webhook body intact for HMAC signature verification
        if (
            req.path === "/api/webhooks/kashier" ||
            req.path === "/api/payments/webhook"
        ) {
            return next();
        }
        sanitizePayload(req.body);
        sanitizePayload(req.query);
        sanitizePayload(req.params);
        next();
    });

    await import("./modules/DB/db.connect.js").then(({ default: connectDB }) => connectDB());

    // ── Warm hot in-memory caches in the background so the first request is instant ──
    Promise.allSettled([
        import("./modules/ingredient/ingredient.services.js").then(({ ingredientService }) =>
            ingredientService.warmCache()
        ),
        import("./modules/subscriptionPackage/subscriptionPackage.services.js").then(
            async ({ fetchPackagesWithTemplateCounts }) => {
                const { memoryCache } = await import("./utilites/cache/memoryCache.js");
                const pkgs = await fetchPackagesWithTemplateCounts();
                memoryCache.set("packages:all", pkgs, 2 * 60 * 1000);
            }
        ),
    ]).catch(() => {});

    // ── Start Cron Jobs ──────────────────────────────────────────────────────────
    startSubscriptionCron();

    // ── Healthcheck (for Docker / Hostinger) ─────────────────────────────────────
    app.get("/health", (_req: Request, res: Response) => {
        res.status(200).json({
            status: "ok",
            uptime: Math.floor(process.uptime()),
            timestamp: new Date().toISOString(),
        });
    });

    // Routes
    if (!isProd || process.env.ENABLE_SWAGGER === "true") {
        const swaggerDocument = JSON.parse(
            fs.readFileSync(new URL("../swagger.json", import.meta.url), "utf8")
        );
        app.use("/api-docs", swaggerUi.serve, swaggerUi.setup(swaggerDocument));
    }
    app.use("/auth", authRouter);
    app.use("/api/packages", packageRouter);
    app.use("/api/templates", templateRouter);
    app.use("/api/categories", categoryRouter);
    app.use("/api/ingredients", ingredientRouter);
    app.use("/api/phases", phaseRouter);
    app.use("/api/formulas", formulaRouter);
    app.use("/api/mbrs", mbrRouter);
    app.use("/api/payments", paymentRouter);
    app.use("/api/blogs", blogRouter);
    app.use("/api/contact", contactRouter);
    app.use("/api/suppliers", supplierRouter);
    app.use("/api/global-rules", globalRuleRouter);
    app.post("/api/newsletter/subscribe", blogService.subscribeNewsletter);
    app.get("/api/newsletter/unsubscribe", blogService.unsubscribeNewsletter);
    app.post("/api/newsletter/unsubscribe", blogService.unsubscribeNewsletter);
    app.use("/api", analyticsRouter);
    app.post("/api/webhooks/kashier", paymentService.handleWebhook);

    app.get("/", (_req: Request, res: Response) => {
        res.send({ message: "Hello, the server is secure and running!" });
    });

    app.use((_req: Request, res: Response) => {
        res.status(404).json({ err_message: "Route not found" });
    });

    app.use((error: any, _req: Request, res: Response, _next: NextFunction) => {
        if (error instanceof ZodError || error?.name === "ZodError") {
            const issues = Array.isArray(error.issues) ? error.issues : [];
            const firstMessage = issues[0]?.message || "Validation error";
            return res.status(400).json({
                err_message: firstMessage,
                errors: issues.map((issue: any) => ({
                    path: issue.path,
                    message: issue.message,
                })),
            });
        }

        const statusCode = error.statusCode || 500;
        const message =
            isProd && statusCode >= 500
                ? "Internal server error"
                : error.message || "Something went wrong!!";

        return res.status(statusCode).json({
            err_message: message,
            errors: error.details?.validationErrors || undefined,
            stack: !isProd ? error.stack : undefined,
        });
    });

    return app;
};