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
import { verifyUnsubscribeToken } from "../../utilites/emails/unsubscribeToken.js";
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
  const escaped = base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const query: any = { slug: new RegExp(`^${escaped}(?:-\\d+)?$`) };
  if (excludeId && mongoose.isValidObjectId(excludeId)) {
    query._id = { $ne: excludeId };
  }

  const existing = await blogModel.find(query).select("slug").lean();
  if (existing.length === 0) return base;

  const taken = new Set(existing.map((doc: any) => doc.slug));
  if (!taken.has(base)) return base;

  let counter = 2;
  while (taken.has(`${base}-${counter}`)) {
    counter++;
  }
  return `${base}-${counter}`;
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
      const { all, category, featured, search, full } = req.query;
      const includeDrafts = all === "true" && (await isRequestFromAdmin(req));
      const wantFull = includeDrafts || full === "true";
      const trimmedSearch = typeof search === "string" ? search.trim().slice(0, 100).toLowerCase() : "";
      const categoryFilter = typeof category === "string" && category !== "all" ? category : "";
      const featuredOnly = featured === "true";

      const cacheKey = includeDrafts
        ? "blogs:list:admin:full"
        : wantFull
        ? "blogs:list:published:full"
        : "blogs:list:published";

      const baseBlogs = await memoryCache.getOrSet(
        cacheKey,
        () => {
          const baseFilter: any = includeDrafts ? {} : { status: "published" };
          const q = blogModel.find(baseFilter);
          if (!wantFull) {
            q.select("-contentEn -contentAr -galleryImages");
          }
          return q.sort({ publishedAt: -1, createdAt: -1 }).lean();
        },
        5 * 60 * 1000
      );

      const blogs = baseBlogs.filter((b: any) => {
        if (categoryFilter && b.category !== categoryFilter) return false;
        if (featuredOnly && !b.featured) return false;
        if (trimmedSearch) {
          const tags = Array.isArray(b.tags) ? b.tags.join(" ") : "";
          const haystack = `${b.titleEn || ""} ${b.titleAr || ""} ${b.excerptEn || ""} ${b.excerptAr || ""} ${b.category || ""} ${b.authorName || ""} ${tags}`.toLowerCase();
          if (!haystack.includes(trimmedSearch)) return false;
        }
        return true;
      });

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
      const normalized = email.trim().toLowerCase();
      await Promise.all([
        newsletterModel.findOneAndUpdate(
          { email: normalized },
          { email: normalized, unsubscribed: false },
          { upsert: true, new: true }
        ),
        userModel.updateOne(
          { email: normalized },
          { $set: { emailNotificationsEnabled: true } }
        ),
      ]);

      res.status(200).json({
        message: "Subscribed to newsletter successfully",
      });
    } catch (error) {
      next(error);
    }
  };

  unsubscribeNewsletter = async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const email = String(req.query.email || req.body?.email || "")
        .trim()
        .toLowerCase();
      const token = String(req.query.token || req.body?.token || "").trim();

      if (!email || !token || !verifyUnsubscribeToken(email, token)) {
        res.status(400).send(
          `<!DOCTYPE html><html><body style="font-family:sans-serif;padding:40px;text-align:center;color:#991B1B;"><h2>Invalid or expired unsubscribe link</h2><p>Please use the unsubscribe link directly from your email.</p></body></html>`
        );
        return;
      }

      await Promise.all([
        userModel.updateOne(
          { email },
          { $set: { emailNotificationsEnabled: false } }
        ),
        newsletterModel.findOneAndUpdate(
          { email },
          { $set: { email, unsubscribed: true } },
          { upsert: true }
        ),
      ]);

      const frontendBase = (
        process.env.FRONTEND_URL || "https://yourbrandformulator.com"
      ).replace(/\/$/, "");

      if (req.method === "POST") {
        res.status(200).json({ message: "Unsubscribed successfully" });
        return;
      }

      res.status(200).send(
        `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>Unsubscribed — Your Brand Cosmetics</title></head><body style="margin:0;padding:48px 16px;background:#F4FBF6;font-family:'Segoe UI',Roboto,sans-serif;text-align:center;color:#1F2937;"><div style="max-width:480px;margin:0 auto;background:#fff;border:1px solid #DCEEE1;border-radius:16px;padding:36px 28px;"><h1 style="margin:0 0 12px;color:#004A25;font-family:Georgia,serif;">You've been unsubscribed</h1><p style="margin:0 0 24px;color:#4B5563;line-height:1.6;">You will no longer receive new article notification emails from Your Brand Cosmetics.</p><a href="${frontendBase}" style="display:inline-block;background:#004A25;color:#fff;text-decoration:none;padding:12px 24px;border-radius:10px;font-weight:600;">Return to Website</a></div></body></html>`
      );
    } catch (error) {
      next(error);
    }
  };
}

export const blogService = new BlogService();
