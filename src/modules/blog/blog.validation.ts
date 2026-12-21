import { z } from "zod";
import {
  hasUnsafeEmbeddedMarkdownUrls,
  zodSafeRasterImage,
} from "../../utilites/security/inputGuards.js";

const safeArticleContent = z
  .string()
  .max(100_000, "Article content exceeds maximum length (100,000 characters)")
  .refine((val) => !hasUnsafeEmbeddedMarkdownUrls(val), {
    message:
      "Article content contains unsafe embedded links or SVG/script data URIs.",
  });

export const createBlogSchema = z
  .object({
    slug: z.string().trim().min(1).max(200).optional(),
    titleEn: z.string().trim().max(300).optional().default(""),
    titleAr: z.string().trim().max(300).optional().default(""),
    excerptEn: z.string().trim().max(1000).optional().default(""),
    excerptAr: z.string().trim().max(1000).optional().default(""),
    contentEn: safeArticleContent.optional().default(""),
    contentAr: safeArticleContent.optional().default(""),
    category: z.string().trim().min(1).max(100).optional().default("Formulation"),
    tags: z.array(z.string().trim().max(50)).max(25).optional().default([]),
    authorName: z.string().trim().max(150).optional().default("Editorial Team"),
    authorRole: z.string().trim().max(150).optional().default("Cosmetic Scientist"),
    authorImage: zodSafeRasterImage(450_000).optional().default(""),
    coverImage: zodSafeRasterImage(1_500_000).optional().default(""),
    galleryImages: z
      .array(zodSafeRasterImage(1_500_000))
      .max(12, "Maximum 12 gallery images allowed per article")
      .optional()
      .default([]),
    readTimeMinutes: z.coerce.number().int().min(1).max(120).optional().default(5),
    featured: z.boolean().optional().default(false),
    status: z.enum(["published", "draft"]).optional().default("published"),
    publishedAt: z.union([z.string(), z.date()]).optional(),
  })
  .refine((data) => Boolean(data.titleEn?.trim() || data.titleAr?.trim()), {
    message: "At least one title (English or Arabic) is required",
    path: ["titleEn"],
  });

export const updateBlogSchema = z.object({
  slug: z.string().trim().min(1).max(200).optional(),
  titleEn: z.string().trim().max(300).optional(),
  titleAr: z.string().trim().max(300).optional(),
  excerptEn: z.string().trim().max(1000).optional(),
  excerptAr: z.string().trim().max(1000).optional(),
  contentEn: safeArticleContent.optional(),
  contentAr: safeArticleContent.optional(),
  category: z.string().trim().min(1).max(100).optional(),
  tags: z.array(z.string().trim().max(50)).max(25).optional(),
  authorName: z.string().trim().max(150).optional(),
  authorRole: z.string().trim().max(150).optional(),
  authorImage: zodSafeRasterImage(450_000).optional(),
  coverImage: zodSafeRasterImage(1_500_000).optional(),
  galleryImages: z
    .array(zodSafeRasterImage(1_500_000))
    .max(12, "Maximum 12 gallery images allowed per article")
    .optional(),
  readTimeMinutes: z.coerce.number().int().min(1).max(120).optional(),
  featured: z.boolean().optional(),
  status: z.enum(["published", "draft"]).optional(),
  publishedAt: z.union([z.string(), z.date()]).optional(),
});

export const newsletterSubscribeSchema = z.object({
  email: z.string().trim().max(160).email("Please provide a valid email address"),
});
