import { Request, Response, NextFunction } from "express";
import { ingredientModel } from "../DB/models/ingredient.model.js";
import { ingredientCategoryModel } from "../DB/models/ingredientCategory.model.js";
import { BadRequestException } from "../../utilites/response/response.js";
import { stripUndefined } from "../../utilites/helpers/stripUndefined.js";
import { memoryCache } from "../../utilites/cache/memoryCache.js";
import * as validation from "./ingredient.validation.js";

class IngredientService {
  constructor() {}

  private generateInternalCode = async (): Promise<string> => {
    const lastIngredient = await ingredientModel
      .findOne()
      .sort({ createdAt: -1 })
      .select("internalCode")
      .lean();

    let nextNumber = 1;
    if (lastIngredient?.internalCode) {
      const match = lastIngredient.internalCode.match(/ING-(\d+)/);
      if (match?.[1]) {
        nextNumber = parseInt(match[1], 10) + 1;
      }
    }

    return `ING-${String(nextNumber).padStart(5, "0")}`;
  };

  private sanitizeChemistry = (chem?: Record<string, any>) => {
    if (!chem || typeof chem !== "object") return undefined;
    return {
      ...(chem.dispersionMethod ? { dispersionMethod: chem.dispersionMethod } : {}),
      ...(chem.charge ? { charge: chem.charge } : {}),
      ...(chem.phRole ? { phRole: chem.phRole } : {}),
      requiresNeutralization: Boolean(chem.requiresNeutralization),
      electrolyteSensitive: Boolean(chem.electrolyteSensitive),
      heatSensitive: Boolean(chem.heatSensitive),
      conditioningPolymer: Boolean(chem.conditioningPolymer),
    };
  };

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const data = validation.createIngredientSchema.parse(req.body);
    const userId = (req as any).user._id;

    const categoryExists = await ingredientCategoryModel.findById(data.categoryId);
    if (!categoryExists) {
      throw new BadRequestException("Category not found");
    }

    const internalCode = await this.generateInternalCode();
    const cleanedChemistry = this.sanitizeChemistry(data.chemistry as any);

    const ingredient = await ingredientModel.create(
      stripUndefined({
        ...data,
        ...(cleanedChemistry ? { chemistry: cleanedChemistry } : {}),
        internalCode,
        createdBy: userId,
      }) as any
    );
    memoryCache.invalidatePrefix("ingredients:");

    res.status(201).json({
      message: "Ingredient created successfully",
      ingredient,
    });
  };

  private getCatalog = async () => {
    const cached = memoryCache.get<any[]>("ingredients:catalog");
    if (cached) return cached;

    const [rawIngredients, rawCategories] = await Promise.all([
      ingredientModel
        .find({})
        .select(
          "commercialName inciName categoryId primaryFunction usageGuidelines chemistry originSource compatibilityScore certifications createdAt"
        )
        .sort({ createdAt: -1 })
        .lean(),
      ingredientCategoryModel.find({}).select("name code iconEnum").lean(),
    ]);

    const categoryMap = new Map<string, any>();
    for (const cat of rawCategories) {
      categoryMap.set(String(cat._id), cat);
    }

    const catalog = rawIngredients.map((ing: any) => {
      const catIdStr = ing.categoryId ? String(ing.categoryId) : "";
      const catDoc = catIdStr ? categoryMap.get(catIdStr) || null : null;
      return {
        ...ing,
        categoryId: catDoc || ing.categoryId,
        _catIdStr: catIdStr,
        _searchHaystack: `${ing.commercialName || ""} ${ing.inciName || ""} ${ing.primaryFunction || ""} ${catDoc?.name || ""}`.toLowerCase(),
        _catHaystack: `${ing.primaryFunction || ""} ${catDoc?.name || ""}`.toLowerCase(),
      };
    });

    memoryCache.set("ingredients:catalog", catalog, 10 * 60 * 1000);
    return catalog;
  };

  private computeStatsFromCatalog = (catalog: any[]) => {
    const cached = memoryCache.get<{
      total: number;
      active: number;
      natural: number;
      recentlyAdded: number;
    }>("ingredients:stats");
    if (cached) return cached;

    const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    let active = 0;
    let natural = 0;
    let recentlyAdded = 0;

    for (const ing of catalog) {
      if (ing._catHaystack.includes("active")) active++;
      if (ing.originSource === "Natural Origin") natural++;
      if (ing.createdAt && new Date(ing.createdAt).getTime() >= sevenDaysAgo) {
        recentlyAdded++;
      }
    }

    const stats = {
      total: catalog.length,
      active,
      natural,
      recentlyAdded,
    };
    memoryCache.set("ingredients:stats", stats, 10 * 60 * 1000);
    return stats;
  };

  private getCachedStats = async () => {
    const catalog = await this.getCatalog();
    return this.computeStatsFromCatalog(catalog);
  };

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const query = validation.ingredientQuerySchema.parse(req.query);
    const qLower = (query.q?.trim() || "").slice(0, 100).toLowerCase();
    const shouldCache = !qLower;
    const cacheKey = `ingredients:list:${JSON.stringify({ ...query, q: "" })}`;
    if (shouldCache) {
      const cached = memoryCache.get<any>(cacheKey);
      if (cached) {
        res.status(200).json(cached);
        return;
      }
    }

    const catalog = await this.getCatalog();
    const stats = this.computeStatsFromCatalog(catalog);

    const catParam = query.category?.trim() || "";
    const isCatObjectId = /^[a-fA-F0-9]{24}$/.test(catParam);
    const catLower = catParam.toLowerCase();

    const filtered = catalog.filter((ing) => {
      if (qLower && !ing._searchHaystack.includes(qLower)) return false;

      if (catParam) {
        if (isCatObjectId) {
          if (ing._catIdStr !== catParam) return false;
        } else {
          if (!ing._catHaystack.includes(catLower)) return false;
        }
      }

      if (query.originSource && ing.originSource !== query.originSource) {
        return false;
      }

      if (
        query.compatibility != null &&
        (ing.compatibilityScore ?? 0) < query.compatibility
      ) {
        return false;
      }

      if (query.certification && query.certification.length > 0) {
        const certs = Array.isArray(ing.certifications) ? ing.certifications : [];
        if (!query.certification.every((c) => certs.includes(c))) {
          return false;
        }
      }

      return true;
    });

    const total = filtered.length;
    const skip = (query.page - 1) * query.limit;
    const pageItems = filtered
      .slice(skip, skip + query.limit)
      .map(({ _catIdStr, _searchHaystack, _catHaystack, ...clean }) => clean);

    const payload = {
      message: "Ingredients retrieved successfully",
      count: pageItems.length,
      total,
      page: query.page,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
      stats,
      ingredients: pageItems,
    };

    if (shouldCache) {
      memoryCache.set(cacheKey, payload, 5 * 60 * 1000);
    }
    res.status(200).json(payload);
  };

  getById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const { id } = validation.ingredientIdParamSchema.parse(req.params);

    const ingredient = await ingredientModel
      .findById(id)
      .populate("categoryId", "name code iconEnum")
      .lean();

    if (!ingredient) {
      throw new BadRequestException("Ingredient not found");
    }

    res.status(200).json({
      message: "Ingredient retrieved successfully",
      ingredient,
    });
  };

  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const { id } = validation.ingredientIdParamSchema.parse(req.params);
    const data = validation.updateIngredientSchema.parse(req.body);

    if (data.categoryId) {
      const categoryExists = await ingredientCategoryModel.findById(data.categoryId);
      if (!categoryExists) {
        throw new BadRequestException("Category not found");
      }
    }

    const updateDoc: Record<string, any> = stripUndefined({ ...data } as any);
    if (data.chemistry !== undefined) {
      updateDoc.chemistry = this.sanitizeChemistry(data.chemistry as any) || {};
    }

    const ingredient = await ingredientModel.findByIdAndUpdate(id, updateDoc, {
      new: true,
      runValidators: true,
    });

    if (!ingredient) {
      throw new BadRequestException("Ingredient not found");
    }
    memoryCache.invalidatePrefix("ingredients:");

    res.status(200).json({
      message: "Ingredient updated successfully",
      ingredient,
    });
  };

  delete = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const { id } = validation.ingredientIdParamSchema.parse(req.params);

    const ingredient = await ingredientModel.findByIdAndDelete(id);
    if (!ingredient) {
      throw new BadRequestException("Ingredient not found");
    }
    memoryCache.invalidatePrefix("ingredients:");

    res.status(200).json({
      message: "Ingredient deleted successfully",
    });
  };

  warmCache = async (): Promise<void> => {
    const catalog = await this.getCatalog();
    this.computeStatsFromCatalog(catalog);
  };

  getStats = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const stats = await this.getCachedStats();

    res.status(200).json({
      message: "Ingredient stats retrieved successfully",
      stats,
    });
  };
}

export const ingredientService = new IngredientService();
