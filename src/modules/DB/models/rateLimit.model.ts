import mongoose, { Schema } from "mongoose";

export interface IRateLimitCounter {
  _id: string;
  hits: number;
  resetAt: Date;
}

const rateLimitSchema = new Schema<IRateLimitCounter>(
  {
    _id: { type: String, required: true },
    hits: { type: Number, required: true, default: 0 },
    // MongoDB TTL monitor removes expired counters automatically
    resetAt: { type: Date, required: true, index: { expires: 0 } },
  },
  { versionKey: false }
);

export const rateLimitModel = mongoose.model<IRateLimitCounter>(
  "RateLimitCounter",
  rateLimitSchema
);
