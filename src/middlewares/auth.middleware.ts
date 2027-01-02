import { Request, Response, NextFunction } from "express";
import { verifyAccessToken, hashToken } from "../utilites/token/token.js";
import { getAccessTokenFromCookie } from "../utilites/token/cookie.js";
import { tokenBlacklistModel } from "../modules/DB/models/tokenBlacklist.model.js";
import { ApplicationException } from "../utilites/response/response.js";
import { userModel } from "../modules/DB/models/user.model.js";
import { memoryCache } from "../utilites/cache/memoryCache.js";

export const protect = async (req: Request, res: Response, next: NextFunction) => {
  try {
    // Strictly read short-lived Access JWT from HttpOnly cookie only (Bearer/Postman disabled)
    const token = getAccessTokenFromCookie(req);
    if (!token) {
      throw new ApplicationException("Not authenticated, please login", 401);
    }

    // Verify JWT signature & expiry synchronously BEFORE touching MongoDB
    let decoded: any;
    try {
      decoded = verifyAccessToken(token);
    } catch {
      throw new ApplicationException("Invalid or expired session, please refresh", 401);
    }

    const tokenHash = hashToken(token);
    const blCacheKey = `auth:bl:${tokenHash}`;
    const userCacheKey = `auth:user:${decoded.id}`;

    let isBlacklisted = memoryCache.get<boolean>(blCacheKey);
    let currentUser = memoryCache.get<any>(userCacheKey);

    if (isBlacklisted === undefined || !currentUser) {
      const [blDoc, userDoc] = await Promise.all([
        isBlacklisted === undefined
          ? tokenBlacklistModel.exists({ token: { $in: [tokenHash, token] } })
          : Promise.resolve(isBlacklisted),
        !currentUser
          ? userModel
              .findById(decoded.id)
              .select("-password -otp -otpExpiresAt -cardToken -refreshTokenHash -avatarUrl")
              .lean()
          : Promise.resolve(currentUser),
      ]);

      isBlacklisted = Boolean(blDoc);
      memoryCache.set(blCacheKey, isBlacklisted, 60 * 1000);

      if (userDoc) {
        currentUser = userDoc;
        memoryCache.set(userCacheKey, currentUser, 60 * 1000);
      }
    }

    if (isBlacklisted) {
      throw new ApplicationException("Session has been logged out", 401);
    }

    if (!currentUser) {
      throw new ApplicationException("The user belonging to this session no longer exists", 401);
    }

    (req as any).user = currentUser;
    next();
  } catch (error) {
    next(error);
  }
};

export const restrictTo = (...roles: string[]) => {
  return (req: Request, res: Response, next: NextFunction) => {
    const userRole = (req as any).user?.role;
    if (!roles.includes(userRole)) {
      return next(
        new ApplicationException("You do not have permission to perform this action", 403)
      );
    }
    next();
  };
};
