import mongoose, { Document, Schema } from "mongoose";

export interface IOrder extends Document {
  userId: mongoose.Types.ObjectId;
  packageId: mongoose.Types.ObjectId;
  /** All packages bought in this order (bundles). Empty/undefined for single-package orders. */
  packageIds?: mongoose.Types.ObjectId[];
  /** Sum of the packages' prices before the bundle discount (bundles only). */
  subtotalAmount?: number;
  /** Bundle discount percent applied to this order (bundles only). */
  bundleDiscountPercent?: number;
  kashierOrderId: string;
  transactionId?: string;
  amount: number;
  currency: string;
  billingCycle?: "monthly" | "yearly";
  status: "pending" | "paid" | "failed" | "refunded";
  paymentMethod?: string;
  cardToken?: string;
  paidAt?: Date;
}

const orderSchema = new Schema<IOrder>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    packageId: {
      type: Schema.Types.ObjectId,
      ref: "SubscriptionPackage",
      required: true,
    },
    packageIds: {
      type: [{ type: Schema.Types.ObjectId, ref: "SubscriptionPackage" }],
      default: undefined,
    },
    subtotalAmount: {
      type: Number,
      min: 0,
    },
    bundleDiscountPercent: {
      type: Number,
      min: 0,
      max: 100,
    },
    kashierOrderId: {
      type: String,
      required: true,
      unique: true,
    },
    transactionId: {
      type: String,
    },
    amount: {
      type: Number,
      required: true,
      min: 0,
    },
    currency: {
      type: String,
      required: true,
      default: "EGP",
    },
    billingCycle: {
      type: String,
      enum: ["monthly", "yearly"],
    },
    status: {
      type: String,
      enum: ["pending", "paid", "failed", "refunded"],
      default: "pending",
    },
    paymentMethod: {
      type: String,
    },
    cardToken: {
      type: String,
      select: false,
    },
    paidAt: {
      type: Date,
    },
  },
  {
    timestamps: true,
  }
);

orderSchema.index({ userId: 1, createdAt: -1 });
orderSchema.index({ userId: 1, status: 1, paidAt: -1 });
orderSchema.index({ status: 1, createdAt: -1 });

export const orderModel = mongoose.model<IOrder>("Order", orderSchema);
