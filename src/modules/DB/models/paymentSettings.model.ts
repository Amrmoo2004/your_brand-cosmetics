import mongoose, { Document, Schema } from "mongoose";

export interface IPaymentSettings extends Document {
  key: string;
  usdExchangeRate: number;
  autoDetectCurrency: boolean;
  usdCheckoutEnabled: boolean;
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
