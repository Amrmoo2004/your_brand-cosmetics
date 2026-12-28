import { Schema, model, Document, Types } from "mongoose";

export interface IBlog extends Document {
  slug: string;
  titleEn: string;
  titleAr: string;
  excerptEn: string;
  excerptAr: string;
  contentEn: string;
  contentAr: string;
  category: string;
  tags: string[];
  authorName: string;
  authorRole: string;
  authorImage: string;
  coverImage: string;
  galleryImages: string[];
  readTimeMinutes: number;
  featured: boolean;
  status: "published" | "draft";
  publishedAt: Date;
  createdBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const blogSchema = new Schema<IBlog>(
  {
    slug: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
      index: true,
    },
    titleEn: { type: String, trim: true, default: "" },
    titleAr: { type: String, trim: true, default: "" },
    excerptEn: { type: String, trim: true, default: "" },
    excerptAr: { type: String, trim: true, default: "" },
    contentEn: { type: String, default: "" },
    contentAr: { type: String, default: "" },
    category: {
      type: String,
      trim: true,
      default: "Formulation",
      index: true,
    },
    tags: { type: [String], default: [] },
    authorName: { type: String, trim: true, default: "Editorial Team" },
    authorRole: { type: String, trim: true, default: "Cosmetic Scientist" },
    authorImage: { type: String, default: "" },
    coverImage: { type: String, default: "" },
    galleryImages: { type: [String], default: [] },
    readTimeMinutes: { type: Number, default: 5, min: 1 },
    featured: { type: Boolean, default: false, index: true },
    status: {
      type: String,
      enum: ["published", "draft"],
      default: "published",
      index: true,
    },
    publishedAt: { type: Date, default: Date.now },
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

blogSchema.index({ status: 1, featured: -1, publishedAt: -1 });
blogSchema.index({ status: 1, category: 1, publishedAt: -1 });

export const blogModel = model<IBlog>("Blog", blogSchema);
