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

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const data = validation.createIngredientSchema.parse(req.body);
    const userId = (req as any).user._id;

    const categoryExists = await ingredientCategoryModel.findById(data.categoryId);
    if (!categoryExists) {
      throw new BadRequestException("Category not found");
    }

    const internalCode = await this.generateInternalCode();

    const ingredient = await ingredientModel.create(
      stripUndefined({ ...data, internalCode, createdBy: userId }) as any
    );
    memoryCache.invalidatePrefix("ingredients:");

    res.status(201).json({
      message: "Ingredient created successfully",
      ingredient,
    });
  };

  private getCachedStats = async () => {
    const cached = memoryCache.get<{
      total: number;
      active: number;
      natural: number;
      recentlyAdded: number;
    }>("ingredients:stats");
    if (cached) return cached;

    const [total, active, natural, recentlyAdded] = await Promise.all([
      ingredientModel.countDocuments(),
      ingredientModel.countDocuments({
        primaryFunction: { $regex: /active/i },
      }),
      ingredientModel.countDocuments({ originSource: "Natural Origin" }),
      ingredientModel.countDocuments({
        createdAt: { $gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
      }),
    ]);

    const stats = { total, active, natural, recentlyAdded };
    memoryCache.set("ingredients:stats", stats, 5 * 60 * 1000);
    return stats;
  };

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const query = validation.ingredientQuerySchema.parse(req.query);
    const cacheKey = `ingredients:list:${JSON.stringify(query)}`;
    const cached = memoryCache.get<any>(cacheKey);
    if (cached) {
      res.status(200).json(cached);
      return;
    }

    const filter: any = {};

    // Search (regex substring match on commercialName, inciName, primaryFunction)
    if (query.q && query.q.trim()) {
      const escaped = query.q.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const rx = new RegExp(escaped, "i");
      filter.$or = [
        { commercialName: rx },
        { inciName: rx },
        { primaryFunction: rx },
      ];
    }

    // Category filter (supports ObjectId or keyword like "active", "preservative")
    if (query.category) {
      if (/^[a-fA-F0-9]{24}$/.test(query.category)) {
        filter.categoryId = query.category;
      } else {
        const escapedCat = query.category.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        filter.primaryFunction = new RegExp(escapedCat, "i");
      }
    }

    // Origin source filter
    if (query.originSource) {
      filter.originSource = query.originSource;
    }

    // Compatibility score filter
    if (query.compatibility != null) {
      filter.compatibilityScore = { $gte: query.compatibility };
    }

    // Certifications filter
    if (query.certification && query.certification.length > 0) {
      filter.certifications = { $all: query.certification };
    }

    const skip = (query.page - 1) * query.limit;

    const [ingredients, total, stats] = await Promise.all([
      ingredientModel
        .find(filter)
        .select("commercialName inciName categoryId primaryFunction originSource compatibilityScore certifications createdAt")
        .populate("categoryId", "name code iconEnum")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(query.limit)
        .lean(),
      ingredientModel.countDocuments(filter),
      this.getCachedStats(),
    ]);

    const payload = {
      message: "Ingredients retrieved successfully",
      count: ingredients.length,
      total,
      page: query.page,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
      stats,
      ingredients,
    };

    memoryCache.set(cacheKey, payload, 5 * 60 * 1000);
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

    const ingredient = await ingredientModel.findByIdAndUpdate(id, data, {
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

  getStats = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const stats = await this.getCachedStats();

    res.status(200).json({
      message: "Ingredient stats retrieved successfully",
      stats,
    });
  };
}

export const ingredientService = new IngredientService();
