import { Schema, model, Document } from "mongoose";

export interface IContactMessage extends Document {
  firstName: string;
  lastName: string;
  email: string;
  company: string;
  inquiryType: "general" | "sales" | "demo" | "support" | "enterprise";
  message: string;
  status: "new" | "read" | "replied";
  createdAt: Date;
  updatedAt: Date;
}

const contactMessageSchema = new Schema<IContactMessage>(
  {
    firstName: { type: String, required: true, trim: true },
    lastName: { type: String, required: true, trim: true },
    email: { type: String, required: true, trim: true, lowercase: true },
    company: { type: String, trim: true, default: "" },
    inquiryType: {
      type: String,
      enum: ["general", "sales", "demo", "support", "enterprise"],
      default: "general",
    },
    message: { type: String, required: true, trim: true },
    status: {
      type: String,
      enum: ["new", "read", "replied"],
      default: "new",
    },
  },
  { timestamps: true }
);

contactMessageSchema.index({ createdAt: -1 });

export const contactMessageModel = model<IContactMessage>(
  "ContactMessage",
  contactMessageSchema
);
