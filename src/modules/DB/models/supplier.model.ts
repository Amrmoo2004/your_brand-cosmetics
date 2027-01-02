import mongoose, { Document, Schema } from "mongoose";

export const SUPPLIER_STATUS_OPTIONS = ["pending", "approved", "rejected"] as const;
export type SupplierStatus = (typeof SUPPLIER_STATUS_OPTIONS)[number];

export const SUPPLIER_SPECIALTY_OPTIONS = [
  "Raw Materials",
  "Packaging",
  "Essential Oils & Extracts",
  "Contract Manufacturing",
  "Lab Equipment",
  "Fragrances",
  "Other",
] as const;
export type SupplierSpecialty = (typeof SUPPLIER_SPECIALTY_OPTIONS)[number];

export interface ISupplier extends Document {
  companyName: string;
  contactName: string;
  email: string;
  phone: string;
  whatsapp?: string;
  website?: string;
  country: string;
  city?: string;
  specialty: SupplierSpecialty;
  productsOffered: string[];
  description?: string;
  logoUrl?: string;
  status: SupplierStatus;
  adminNotes?: string;
  isFeatured: boolean;
  reviewedBy?: mongoose.Types.ObjectId;
  reviewedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const supplierSchema = new Schema<ISupplier>(
  {
    companyName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160,
    },
    contactName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 160,
    },
    phone: {
      type: String,
      required: true,
      trim: true,
      maxlength: 40,
    },
    whatsapp: {
      type: String,
      trim: true,
      maxlength: 40,
    },
    website: {
      type: String,
      trim: true,
      maxlength: 300,
    },
    country: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
    },
    city: {
      type: String,
      trim: true,
      maxlength: 80,
    },
    specialty: {
      type: String,
      enum: SUPPLIER_SPECIALTY_OPTIONS,
      default: "Raw Materials",
    },
    productsOffered: {
      type: [String],
      default: [],
    },
    description: {
      type: String,
      trim: true,
      maxlength: 2000,
    },
    logoUrl: {
      type: String,
      trim: true,
      maxlength: 500,
    },
    status: {
      type: String,
      enum: SUPPLIER_STATUS_OPTIONS,
      default: "pending",
    },
    adminNotes: {
      type: String,
      trim: true,
      maxlength: 1500,
    },
    isFeatured: {
      type: Boolean,
      default: false,
    },
    reviewedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    reviewedAt: {
      type: Date,
    },
  },
  { timestamps: true }
);

supplierSchema.index({ status: 1, isFeatured: -1, createdAt: -1 });
supplierSchema.index({ specialty: 1, status: 1 });
supplierSchema.index({ email: 1, status: 1 });
supplierSchema.index({ createdAt: -1 });

export const supplierModel = mongoose.model<ISupplier>("Supplier", supplierSchema);
