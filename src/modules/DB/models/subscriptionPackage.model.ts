import mongoose, { Document, Schema } from "mongoose";

export type PackageOfferType = "none" | "percentage" | "fixed";

export interface ISubscriptionPackage extends Document {
  name: string;
  description: string;
  price: number;
  usdPrice?: number | null;
  allowMonthly: boolean;
  allowYearly: boolean;
  annualDiscountPercent: number;
  offerType: PackageOfferType;
  offerValue: number;
  usdOfferValue?: number | null;
  offerLabel?: string;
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
    usdPrice: {
      type: Number,
      default: null,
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
    offerType: {
      type: String,
      enum: ["none", "percentage", "fixed"],
      default: "none",
    },
    offerValue: {
      type: Number,
      default: 0,
      min: 0,
    },
    usdOfferValue: {
      type: Number,
      default: null,
      min: 0,
    },
    offerLabel: {
      type: String,
      trim: true,
      maxlength: 40,
      default: "",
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

subscriptionPackageSchema.index({ activeStatus: 1, price: 1 });

export const subscriptionPackageModel = mongoose.model<ISubscriptionPackage>(
  "SubscriptionPackage",
  subscriptionPackageSchema
);
