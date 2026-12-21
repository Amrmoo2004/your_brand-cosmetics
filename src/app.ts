import express, { Request, Response, NextFunction } from "express";
import { ZodError } from "zod";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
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
import swaggerUi from "swagger-ui-express";
import fs from "fs";

const swaggerDocument = JSON.parse(
    fs.readFileSync(new URL("../swagger.json", import.meta.url), "utf8")
);

const sanitizeObject = (obj: any): void => {
    if (!obj || typeof obj !== "object") return;
    for (const key of Object.keys(obj)) {
        if (key.startsWith("$") || key.includes(".")) {
            delete obj[key];
            continue;
        }
        sanitizeObject(obj[key]);
    }
};

export const bootstrap = async (): Promise<express.Application> => {
    dotenv.config();
    const isProd = process.env.NODE_ENV === "production";

    const app: express.Application = express();
    app.disable("x-powered-by");
    app.set("trust proxy", 1);

    const allowedOrigins = (process.env.CORS_ORIGIN || "")
        .split(",")
        .map((o) => o.trim().replace(/\/$/, ""))
        .filter(Boolean);

    const corsOptions: cors.CorsOptions = {
        origin: (origin, callback) => {
            // Allow requests with no Origin (e.g. Kashier webhooks, curl, healthchecks)
            if (!origin) return callback(null, true);
            if (allowedOrigins.length === 0 || allowedOrigins.includes("*")) {
                return callback(null, true);
            }
            const normalized = origin.replace(/\/$/, "");
            if (allowedOrigins.includes(normalized)) {
                return callback(null, true);
            }
            return callback(new Error(`CORS blocked for origin: ${origin}`));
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
    // Global: 1000 requests per 15 minutes per IP
    const globalLimiter = rateLimit({
        windowMs: 15 * 60 * 1000,
        max: 1000,
        standardHeaders: true,
        legacyHeaders: false,
        skip: (req) => req.method === "OPTIONS" || req.path === "/health",
        message: { success: false, message: "Too many requests, please try again later." },
    });
    app.use(globalLimiter);

    const authLimiter = rateLimit({
        windowMs: 15 * 60 * 1000,
        max: 30,
        standardHeaders: true,
        legacyHeaders: false,
        skip: (req) => req.method === "OPTIONS",
        message: { success: false, message: "Too many login attempts, please try again later." },
    });
    app.use("/auth", authLimiter);

    // ── Body Parsers & NoSQL Injection Sanitizer ─────────────────────────────────
    app.use(
        express.json({
            limit: "10mb",
            verify: (req: any, res, buf) => {
                req.rawBody = buf;
            },
        })
    );
    app.use(express.urlencoded({ extended: true, limit: "10mb" }));

    app.use((req: Request, _res: Response, next: NextFunction) => {
        // Keep Kashier webhook body intact for HMAC signature verification
        if (
            req.path === "/api/webhooks/kashier" ||
            req.path === "/api/payments/webhook"
        ) {
            return next();
        }
        sanitizeObject(req.body);
        sanitizeObject(req.query);
        sanitizeObject(req.params);
        next();
    });

    await import("./modules/DB/db.connect.js").then(({ default: connectDB }) => connectDB());

    // ── Warm hot in-memory caches in the background so the first request is instant ──
    Promise.allSettled([
        import("./modules/ingredient/ingredient.services.js").then(({ ingredientService }) =>
            ingredientService.warmCache()
        ),
        import("./modules/DB/models/subscriptionPackage.model.js").then(
            async ({ subscriptionPackageModel }) => {
                const { memoryCache } = await import("./utilites/cache/memoryCache.js");
                const pkgs = await subscriptionPackageModel.find().sort({ price: 1 }).lean();
                memoryCache.set("packages:all", pkgs, 5 * 60 * 1000);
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