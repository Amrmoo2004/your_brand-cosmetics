import mongoose, { Document, Schema } from "mongoose";

export interface ISubscriptionPackage extends Document {
  name: string;
  description: string;
  price: number;
  allowMonthly: boolean;
  allowYearly: boolean;
  annualDiscountPercent: number;
  currency: string;
  durationDays: number;
  features: string[];
  activeStatus: boolean;
  createdBy: mongoose.Types.ObjectId;
}

const subscriptionPackageSchema = new Schema<ISubscriptionPackage>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    description: {
      type: String,
      required: true,
      trim: true,
    },
    price: {
      type: Number,
      required: true,
      min: 0,
    },
    allowMonthly: {
      type: Boolean,
      default: true,
    },
    allowYearly: {
      type: Boolean,
      default: true,
    },
    annualDiscountPercent: {
      type: Number,
      default: 20,
      min: 0,
      max: 80,
    },
    currency: {
      type: String,
      default: "USD",
    },
    durationDays: {
      type: Number,
      required: true,
      min: 1,
      default: 365,
    },
    features: {
      type: [String],
      default: [],
    },
    activeStatus: {
      type: Boolean,
      default: true,
    },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
  },
  {
    timestamps: true,
  }
);

export const subscriptionPackageModel = mongoose.model<ISubscriptionPackage>(
  "SubscriptionPackage",
  subscriptionPackageSchema
);
