import { z } from "zod";
import {
  SUPPLIER_SPECIALTY_OPTIONS,
  SUPPLIER_STATUS_OPTIONS,
} from "../DB/models/supplier.model.js";
import {
  zodSafeOptionalHttpUrl,
  zodSafeRasterImage,
} from "../../utilites/security/inputGuards.js";

const optionalUrl = zodSafeOptionalHttpUrl(300);

export const submitSupplierSchema = z.object({
  companyName: z.string().trim().min(2, "Company name is required").max(160),
  contactName: z.string().trim().min(2, "Contact name is required").max(120),
  email: z.string().trim().email("Valid email is required").max(160),
  phone: z.string().trim().min(6, "Phone number is required").max(40),
  whatsapp: z.string().trim().max(40).optional(),
  website: optionalUrl,
  country: z.string().trim().min(2, "Country is required").max(80),
  city: z.string().trim().max(80).optional(),
  specialty: z.enum(SUPPLIER_SPECIALTY_OPTIONS).default("Raw Materials"),
  productsOffered: z
    .union([z.array(z.string().trim().min(1).max(80)), z.string()])
    .optional()
    .transform((val) => {
      if (Array.isArray(val)) return val.map((s) => s.trim()).filter(Boolean).slice(0, 20);
      if (typeof val === "string") {
        return val
          .split(/[,،\n]+/)
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 20);
      }
      return [];
    }),
  description: z.string().trim().max(2000).optional(),
  logoUrl: zodSafeRasterImage(450_000).optional(),
});

export const adminCreateSupplierSchema = submitSupplierSchema.extend({
  status: z.enum(SUPPLIER_STATUS_OPTIONS).default("approved"),
  isFeatured: z.boolean().optional().default(false),
  adminNotes: z.string().trim().max(1500).optional(),
});

export const updateSupplierSchema = adminCreateSupplierSchema.partial();

export const reviewSupplierSchema = z.object({
  status: z.enum(SUPPLIER_STATUS_OPTIONS),
  adminNotes: z.string().trim().max(1500).optional(),
  isFeatured: z.boolean().optional(),
});

export const supplierIdParamSchema = z.object({
  id: z.string().length(24, "Invalid supplier ID"),
});
