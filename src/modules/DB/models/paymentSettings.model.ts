import mongoose, { Document, Schema } from "mongoose";

export interface IPaymentSettings extends Document {
  key: string;
  usdExchangeRate: number;
  autoDetectCurrency: boolean;
  usdCheckoutEnabled: boolean;
  bundleDiscountEnabled: boolean;
  bundleDiscountPercent: number;
  updatedBy?: mongoose.Types.ObjectId;
}

const paymentSettingsSchema = new Schema<IPaymentSettings>(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      default: "default",
    },
    usdExchangeRate: {
      type: Number,
      required: true,
      min: 1,
      max: 10000,
      default: 50,
    },
    autoDetectCurrency: {
      type: Boolean,
      default: true,
    },
    usdCheckoutEnabled: {
      type: Boolean,
      default: false,
    },
    // "Buy 2+ packages together" offer: percentage taken off the combined total
    bundleDiscountEnabled: {
      type: Boolean,
      default: false,
    },
    bundleDiscountPercent: {
      type: Number,
      min: 0,
      max: 99,
      default: 0,
    },
    updatedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
  },
  {
    timestamps: true,
  }
);

export const paymentSettingsModel = mongoose.model<IPaymentSettings>(
  "PaymentSettings",
  paymentSettingsSchema
);
