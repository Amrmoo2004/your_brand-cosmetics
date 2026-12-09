import { z } from "zod";

export const createBlogSchema = z
  .object({
    slug: z.string().trim().min(1).max(200).optional(),
    titleEn: z.string().trim().max(300).optional().default(""),
    titleAr: z.string().trim().max(300).optional().default(""),
    excerptEn: z.string().trim().max(1000).optional().default(""),
    excerptAr: z.string().trim().max(1000).optional().default(""),
    contentEn: z.string().optional().default(""),
    contentAr: z.string().optional().default(""),
    category: z.string().trim().min(1).max(100).optional().default("Formulation"),
    tags: z.array(z.string().trim()).optional().default([]),
    authorName: z.string().trim().max(150).optional().default("Editorial Team"),
    authorRole: z.string().trim().max(150).optional().default("Cosmetic Scientist"),
    authorImage: z.string().optional().default(""),
    coverImage: z.string().optional().default(""),
    galleryImages: z.array(z.string()).optional().default([]),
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
  contentEn: z.string().optional(),
  contentAr: z.string().optional(),
  category: z.string().trim().min(1).max(100).optional(),
  tags: z.array(z.string().trim()).optional(),
  authorName: z.string().trim().max(150).optional(),
  authorRole: z.string().trim().max(150).optional(),
  authorImage: z.string().optional(),
  coverImage: z.string().optional(),
  galleryImages: z.array(z.string()).optional(),
  readTimeMinutes: z.coerce.number().int().min(1).max(120).optional(),
  featured: z.boolean().optional(),
  status: z.enum(["published", "draft"]).optional(),
  publishedAt: z.union([z.string(), z.date()]).optional(),
});

export const newsletterSubscribeSchema = z.object({
  email: z.string().trim().email("Please provide a valid email address"),
});
