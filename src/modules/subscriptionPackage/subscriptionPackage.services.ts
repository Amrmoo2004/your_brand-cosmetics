import { Request, Response, NextFunction } from "express";
import { subscriptionPackageModel } from "../DB/models/subscriptionPackage.model.js";
import { formulaTemplateModel } from "../DB/models/formulaTemplate.model.js";
import { BadRequestException } from "../../utilites/response/response.js";
import { stripUndefined } from "../../utilites/helpers/stripUndefined.js";
import { memoryCache } from "../../utilites/cache/memoryCache.js";
import { getAccessTokenFromCookie } from "../../utilites/token/cookie.js";
import { verifyAccessToken } from "../../utilites/token/token.js";
import {
  detectVisitorCurrency,
  getPaymentSettings,
  projectPackageForVisitor,
} from "../../utilites/currency/currency.js";
import * as validation from "./subscriptionPackage.validation.js";

function isRequestAdmin(req: Request): boolean {
  try {
    const token = getAccessTokenFromCookie(req);
    if (!token) return false;
    const decoded = verifyAccessToken(token);
    return String(decoded?.role || "").toLowerCase() === "admin";
  } catch {
    return false;
  }
}

export async function fetchPackagesWithTemplateCounts(): Promise<any[]> {
  const [packages, counts] = await Promise.all([
    subscriptionPackageModel.find().sort({ price: 1 }).lean(),
    formulaTemplateModel.aggregate([
      { $match: { activeStatus: { $ne: false } } },
      { $group: { _id: "$packageId", count: { $sum: 1 } } },
    ]),
  ]);

  const countMap = new Map<string, number>();
  for (const row of counts) {
    if (row?._id) {
      countMap.set(String(row._id), Number(row.count) || 0);
    }
  }

  return packages.map((pkg: any) => ({
    ...pkg,
    templateCount: countMap.get(String(pkg._id)) ?? 0,
  }));
}

class SubscriptionPackageService {
  constructor() {}

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const data = validation.createPackageSchema.parse(req.body);
    const userId = (req as any).user._id;

    const subscriptionPackage = await subscriptionPackageModel.create(
      stripUndefined({ ...data, createdBy: userId }) as any
    );
    memoryCache.invalidatePrefix("packages:");

    res.status(201).json({
      message: "Subscription Package created successfully",
      subscriptionPackage,
    });
  };

  getAllAdmin = async (_req: Request, res: Response, _next: NextFunction): Promise<void> => {
    const cacheKey = "packages:all";
    let packages = memoryCache.get<any[]>(cacheKey);

    if (!packages) {
      packages = await fetchPackagesWithTemplateCounts();
      memoryCache.set(cacheKey, packages, 2 * 60 * 1000);
    }

    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    res.status(200).json({
      message: "Subscription Packages retrieved successfully",
      count: packages.length,
      packages,
    });
  };

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const cacheKey = "packages:all";
    let packages = memoryCache.get<any[]>(cacheKey);

    if (!packages) {
      packages = await fetchPackagesWithTemplateCounts();
      memoryCache.set(cacheKey, packages, 2 * 60 * 1000);
    }

    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    res.setHeader("Vary", "CF-IPCountry");

    if (isRequestAdmin(req)) {
      res.status(200).json({
        message: "Subscription Packages retrieved successfully",
        count: packages.length,
        packages,
      });
      return;
    }

    const visitor = detectVisitorCurrency(req);
    const settings = await getPaymentSettings();
    const targetCurrency = settings.autoDetectCurrency ? visitor.detectedCurrency : "EGP";
    const projectedPackages = packages.map((pkg) =>
      projectPackageForVisitor(pkg, targetCurrency, settings)
    );

    res.status(200).json({
      message: "Subscription Packages retrieved successfully",
      count: projectedPackages.length,
      packages: projectedPackages,
    });
  };

  getById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const { id } = validation.packageIdParamSchema.parse(req.params);

    const [subscriptionPackage, templateCount] = await Promise.all([
      subscriptionPackageModel.findById(id).lean(),
      formulaTemplateModel.countDocuments({
        packageId: id,
        activeStatus: { $ne: false },
      }),
    ]);
    if (!subscriptionPackage) {
      throw new BadRequestException("Subscription Package not found");
    }

    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    res.setHeader("Vary", "CF-IPCountry");

    const raw = {
      ...subscriptionPackage,
      templateCount,
    };

    if (isRequestAdmin(req)) {
      res.status(200).json({
        message: "Subscription Package retrieved successfully",
        subscriptionPackage: raw,
      });
      return;
    }

    const visitor = detectVisitorCurrency(req);
    const settings = await getPaymentSettings();
    const targetCurrency = settings.autoDetectCurrency ? visitor.detectedCurrency : "EGP";

    res.status(200).json({
      message: "Subscription Package retrieved successfully",
      subscriptionPackage: projectPackageForVisitor(raw, targetCurrency, settings),
    });
  };

  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const { id } = validation.packageIdParamSchema.parse(req.params);
    const data = validation.updatePackageSchema.parse(req.body);

    const subscriptionPackage = await subscriptionPackageModel.findByIdAndUpdate(
      id,
      stripUndefined(data as any),
      { new: true, runValidators: true }
    );

    if (!subscriptionPackage) {
      throw new BadRequestException("Subscription Package not found");
    }
    memoryCache.invalidatePrefix("packages:");
    memoryCache.invalidatePrefix("templates:");

    res.status(200).json({
      message: "Subscription Package updated successfully",
      subscriptionPackage,
    });
  };

  delete = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const { id } = validation.packageIdParamSchema.parse(req.params);

    const subscriptionPackage = await subscriptionPackageModel.findByIdAndDelete(id);
    if (!subscriptionPackage) {
      throw new BadRequestException("Subscription Package not found");
    }
    memoryCache.invalidatePrefix("packages:");
    memoryCache.invalidatePrefix("templates:");

    res.status(200).json({
      message: "Subscription Package deleted successfully",
    });
  };
}

export const subscriptionPackageService = new SubscriptionPackageService();
