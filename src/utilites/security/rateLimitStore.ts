import type { Store, Options, IncrementResponse } from "express-rate-limit";
import { rateLimitModel } from "../../modules/DB/models/rateLimit.model.js";

/**
 * Atomically increments a persistent counter stored in MongoDB.
 * Counters survive container restarts and expire automatically via a TTL index.
 */
export async function incrementCounter(
  key: string,
  windowMs: number
): Promise<{ hits: number; resetAt: Date }> {
  const now = new Date();

  // 1. Increment an existing, still-active window
  const active = await rateLimitModel
    .findOneAndUpdate(
      { _id: key, resetAt: { $gt: now } },
      { $inc: { hits: 1 } },
      { returnDocument: "after" }
    )
    .lean();
  if (active) return { hits: active.hits, resetAt: active.resetAt };

  // 2. Start a fresh window (missing or expired counter)
  const resetAt = new Date(now.getTime() + windowMs);
  try {
    const fresh = await rateLimitModel
      .findOneAndUpdate(
        { _id: key },
        { $set: { hits: 1, resetAt } },
        { upsert: true, returnDocument: "after" }
      )
      .lean();
    return { hits: fresh?.hits ?? 1, resetAt: fresh?.resetAt ?? resetAt };
  } catch (err: any) {
    // Concurrent upsert race on the same key — retry the increment once
    if (err?.code === 11000) {
      const retry = await rateLimitModel
        .findOneAndUpdate({ _id: key }, { $inc: { hits: 1 } }, { returnDocument: "after" })
        .lean();
      if (retry) return { hits: retry.hits, resetAt: retry.resetAt };
    }
    throw err;
  }
}

export async function getCounter(key: string): Promise<number> {
  const doc = await rateLimitModel
    .findOne({ _id: key, resetAt: { $gt: new Date() } })
    .select("hits")
    .lean();
  return doc?.hits ?? 0;
}

export async function resetCounter(key: string): Promise<void> {
  await rateLimitModel.deleteOne({ _id: key });
}

/**
 * express-rate-limit Store backed by MongoDB (persistent across restarts).
 */
export class MongoRateLimitStore implements Store {
  windowMs = 15 * 60 * 1000;
  prefix: string;
  localKeys = false;

  constructor(prefix: string) {
    this.prefix = `rl:${prefix}:`;
  }

  init(options: Options): void {
    this.windowMs = options.windowMs;
  }

  async get(key: string): Promise<IncrementResponse | undefined> {
    const doc = await rateLimitModel
      .findOne({ _id: this.prefix + key, resetAt: { $gt: new Date() } })
      .lean();
    return doc ? { totalHits: doc.hits, resetTime: doc.resetAt } : undefined;
  }

  async increment(key: string): Promise<IncrementResponse> {
    const { hits, resetAt } = await incrementCounter(this.prefix + key, this.windowMs);
    return { totalHits: hits, resetTime: resetAt };
  }

  async decrement(key: string): Promise<void> {
    await rateLimitModel.updateOne(
      { _id: this.prefix + key, hits: { $gt: 0 } },
      { $inc: { hits: -1 } }
    );
  }

  async resetKey(key: string): Promise<void> {
    await resetCounter(this.prefix + key);
  }
}
