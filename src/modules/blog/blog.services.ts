import { Request, Response, NextFunction } from "express";
import mongoose from "mongoose";
import { blogModel } from "../DB/models/blog.model.js";
import { newsletterModel } from "../DB/models/newsletter.model.js";
import { userModel } from "../DB/models/user.model.js";
import { BadRequestException, ApplicationException } from "../../utilites/response/response.js";
import { stripUndefined } from "../../utilites/helpers/stripUndefined.js";
import { getAccessTokenFromCookie } from "../../utilites/token/cookie.js";
import { verifyAccessToken } from "../../utilites/token/token.js";
import { memoryCache } from "../../utilites/cache/memoryCache.js";
import { emailEmitter } from "../../utilites/events/email.event.js";
import * as validation from "./blog.validation.js";

function slugify(text: string): string {
  const base = String(text || "")
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "")
    .replace(/[\s_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return base || `article-${Date.now()}`;
}

async function ensureUniqueSlug(desired: string, excludeId?: string): Promise<string> {
  const base = slugify(desired);
  let candidate = base;
  let counter = 2;

  while (true) {
    const query: any = { slug: candidate };
    if (excludeId && mongoose.isValidObjectId(excludeId)) {
      query._id = { $ne: excludeId };
    }
    const exists = await blogModel.exists(query);
    if (!exists) return candidate;
    candidate = `${base}-${counter++}`;
  }
}

async function isRequestFromAdmin(req: Request): Promise<boolean> {
  try {
    const token = getAccessTokenFromCookie(req);
    if (!token) return false;
    const decoded: any = verifyAccessToken(token);
    if (!decoded?.id) return false;
    const cachedUser = memoryCache.get<any>(`auth:user:${decoded.id}`);
    if (cachedUser) return cachedUser.role === "admin";
    const user = await userModel.findById(decoded.id).select("-password -refreshTokenHash").lean();
    if (user) memoryCache.set(`auth:user:${decoded.id}`, user, 60 * 1000);
    return user?.role === "admin";
  } catch {
    return false;
  }
}

class BlogService {
  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = validation.createBlogSchema.parse(req.body);
      const userId = (req as any).user?._id;

      const uniqueSlug = await ensureUniqueSlug(
        data.slug || data.titleEn || data.titleAr || `article-${Date.now()}`
      );

      const blog = await blogModel.create(
        stripUndefined({
          ...data,
          slug: uniqueSlug,
          publishedAt: data.publishedAt ? new Date(data.publishedAt) : new Date(),
          createdBy: userId,
        }) as any
      );
      memoryCache.invalidatePrefix("blogs:");

      if (blog.status === "published") {
        emailEmitter.emit("sendNewBlogNotification", blog);
      }

      res.status(201).json({
        message: "Article created successfully",
        blog,
      });
    } catch (error) {
      next(error);
    }
  };

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { all, category, featured, search } = req.query;
      const includeDrafts = all === "true" && (await isRequestFromAdmin(req));
      const trimmedSearch = typeof search === "string" ? search.trim().slice(0, 100) : "";
      const shouldCache = !trimmedSearch;
      const cacheKey = `blogs:list:${JSON.stringify({ includeDrafts, category, featured })}`;
      if (shouldCache) {
        const cached = memoryCache.get<any[]>(cacheKey);
        if (cached) {
          res.status(200).json({
            message: "Articles retrieved successfully",
            count: cached.length,
            blogs: cached,
          });
          return;
        }
      }

      const filter: any = {};
      if (!includeDrafts) {
        filter.status = "published";
      }
      if (category && typeof category === "string" && category !== "all") {
        filter.category = category;
      }
      if (featured === "true") {
        filter.featured = true;
      }
      if (trimmedSearch) {
        const regex = new RegExp(trimmedSearch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
        filter.$or = [
          { titleEn: regex },
          { titleAr: regex },
          { excerptEn: regex },
          { excerptAr: regex },
          { category: regex },
          { authorName: regex },
          { tags: regex },
        ];
      }

      const blogs = await blogModel
        .find(filter)
        .sort({ publishedAt: -1, createdAt: -1 })
        .lean();

      if (shouldCache) {
        memoryCache.set(cacheKey, blogs, 5 * 60 * 1000);
      }

      res.status(200).json({
        message: "Articles retrieved successfully",
        count: blogs.length,
        blogs,
      });
    } catch (error) {
      next(error);
    }
  };

  getById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const idOrSlug = String(req.params.id || "").trim();
      if (!idOrSlug) {
        throw new BadRequestException("Article identifier is required");
      }

      const itemCacheKey = `blogs:item:${idOrSlug.toLowerCase()}`;
      let blog = memoryCache.get<any>(itemCacheKey);
      if (!blog) {
        const query = mongoose.isValidObjectId(idOrSlug)
          ? { $or: [{ _id: idOrSlug }, { slug: idOrSlug.toLowerCase() }] }
          : { slug: idOrSlug.toLowerCase() };

        blog = await blogModel.findOne(query).lean();
        if (blog && blog.status === "published") {
          memoryCache.set(itemCacheKey, blog, 5 * 60 * 1000);
        }
      }
      if (!blog) {
        throw new ApplicationException("Article not found", 404);
      }

      if (blog.status === "draft") {
        const admin = await isRequestFromAdmin(req);
        if (!admin) {
          throw new ApplicationException("Article not found", 404);
        }
      }

      res.status(200).json({
        message: "Article retrieved successfully",
        blog,
      });
    } catch (error) {
      next(error);
    }
  };

  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const idOrSlug = String(req.params.id || "").trim();
      const data = validation.updateBlogSchema.parse(req.body);

      const query = mongoose.isValidObjectId(idOrSlug)
        ? { _id: idOrSlug }
        : { slug: idOrSlug.toLowerCase() };

      const existing = await blogModel.findOne(query);
      if (!existing) {
        throw new ApplicationException("Article not found", 404);
      }

      const updatePayload: any = stripUndefined({ ...data });
      if (data.slug && data.slug !== existing.slug) {
        updatePayload.slug = await ensureUniqueSlug(data.slug, String(existing._id));
      }
      if (data.publishedAt) {
        updatePayload.publishedAt = new Date(data.publishedAt);
      }

      const wasPublished = existing.status === "published";
      const blog = await blogModel.findByIdAndUpdate(existing._id, updatePayload, {
        returnDocument: "after",
        runValidators: true,
      });
      memoryCache.invalidatePrefix("blogs:");

      if (!wasPublished && blog?.status === "published") {
        emailEmitter.emit("sendNewBlogNotification", blog);
      }

      res.status(200).json({
        message: "Article updated successfully",
        blog,
      });
    } catch (error) {
      next(error);
    }
  };

  delete = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const idOrSlug = String(req.params.id || "").trim();
      const query = mongoose.isValidObjectId(idOrSlug)
        ? { _id: idOrSlug }
        : { slug: idOrSlug.toLowerCase() };

      const deleted = await blogModel.findOneAndDelete(query);
      if (!deleted) {
        throw new ApplicationException("Article not found", 404);
      }
      memoryCache.invalidatePrefix("blogs:");

      res.status(200).json({
        message: "Article deleted successfully",
      });
    } catch (error) {
      next(error);
    }
  };

  subscribeNewsletter = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const { email } = validation.newsletterSubscribeSchema.parse(req.body);
      await newsletterModel.findOneAndUpdate(
        { email: email.toLowerCase() },
        { email: email.toLowerCase() },
        { upsert: true, new: true }
      );

      res.status(200).json({
        message: "Subscribed to newsletter successfully",
      });
    } catch (error) {
      next(error);
    }
  };
}

export const blogService = new BlogService();
