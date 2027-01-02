import { Schema, model, Document } from "mongoose";

export interface INewsletterSubscriber extends Document {
  email: string;
  unsubscribed: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const newsletterSchema = new Schema<INewsletterSubscriber>(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
    },
    unsubscribed: {
      type: Boolean,
      default: false,
    },
  },
  { timestamps: true }
);

newsletterSchema.index({ unsubscribed: 1 });

export const newsletterModel = model<INewsletterSubscriber>(
  "NewsletterSubscriber",
  newsletterSchema
);
