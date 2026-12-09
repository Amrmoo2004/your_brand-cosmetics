import crypto from "crypto";
import jwt, { JwtPayload, SignOptions } from "jsonwebtoken";
import dotenv from "dotenv";

dotenv.config();

const getAccessSecret = (): string => {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("JWT_SECRET is not defined in environment variables");
  }
  return secret;
};

const getRefreshSecret = (): string => {
  const refreshSecret = process.env.JWT_REFRESH_SECRET;
  if (refreshSecret) return refreshSecret;
  return `${getAccessSecret()}_refresh_v1`;
};

export const generateAccessToken = (payload: Record<string, any>): string => {
  return jwt.sign(
    { ...payload, type: "access" },
    getAccessSecret(),
    { expiresIn: "15m" } as SignOptions
  );
};

export const generateRefreshToken = (payload: Record<string, any>): string => {
  return jwt.sign(
    { ...payload, type: "refresh", jti: crypto.randomUUID() },
    getRefreshSecret(),
    { expiresIn: "7d" } as SignOptions
  );
};

export const verifyAccessToken = (token: string): JwtPayload => {
  const decoded = jwt.verify(token, getAccessSecret()) as JwtPayload;
  if (decoded?.type && decoded.type !== "access") {
    throw new Error("Invalid token type");
  }
  return decoded;
};

export const verifyRefreshToken = (token: string): JwtPayload => {
  const decoded = jwt.verify(token, getRefreshSecret()) as JwtPayload;
  if (decoded?.type !== "refresh") {
    throw new Error("Invalid refresh token type");
  }
  return decoded;
};

export const hashToken = (token: string): string => {
  return crypto.createHash("sha256").update(token).digest("hex");
};

// Backwards-compatible aliases
export const generateToken = generateAccessToken;
export const verifyToken = verifyAccessToken;
