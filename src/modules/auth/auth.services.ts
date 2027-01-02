import crypto from "crypto";
import { Request, Response, NextFunction } from "express";
import * as validation from "./auth.validaiton.js";
import { userModel } from "../DB/models/user.model.js";
import { tokenBlacklistModel } from "../DB/models/tokenBlacklist.model.js";
import { memoryCache } from "../../utilites/cache/memoryCache.js";
import { BadRequestException, ApplicationException } from "../../utilites/response/response.js";
import { generatehash, comparehash } from "../../utilites/hashing/hash.js";
import {
  generateAccessToken,
  generateRefreshToken,
  verifyRefreshToken,
  hashToken,
} from "../../utilites/token/token.js";
import {
  setAuthCookies,
  clearAuthCookies,
  getAccessTokenFromCookie,
  getRefreshTokenFromCookie,
} from "../../utilites/token/cookie.js";
import { emailEmitter } from "../../utilites/events/email.event.js";
import { OAuth2Client } from "google-auth-library";
import { isSafeRasterImageSource, safeStringEqual } from "../../utilites/security/inputGuards.js";
import { incrementCounter, getCounter, resetCounter } from "../../utilites/security/rateLimitStore.js";

const generateOTP = () => crypto.randomInt(100000, 1000000).toString();
const MAX_OTP_ATTEMPTS = 5;
const OTP_ATTEMPT_TTL_MS = 15 * 60 * 1000;
const OTP_COOLDOWN_MS = 60 * 1000;
const MAX_LOGIN_FAILURES = 10;
const LOGIN_LOCK_WINDOW_MS = 15 * 60 * 1000;

/** OTPs are stored as SHA-256 hashes (prefixed) so a DB leak never exposes live codes. */
const OTP_HASH_PREFIX = "OTP:";
const hashOtp = (otp: string): string => `${OTP_HASH_PREFIX}${hashToken(otp)}`;
const otpMatches = (stored: string | undefined | null, input: string): boolean => {
  if (!stored || !input) return false;
  if (stored.startsWith(OTP_HASH_PREFIX)) {
    return safeStringEqual(stored, hashOtp(input));
  }
  // Legacy plaintext OTP issued before hashing rollout (expires within 10 minutes)
  return /^\d{6}$/.test(stored) && safeStringEqual(stored, input);
};

/** Blacklist stores SHA-256 hashes of tokens, never raw JWTs. */
const blacklistToken = (token: string) =>
  tokenBlacklistModel.create({ token: hashToken(token) }).catch(() => {});
const isTokenBlacklisted = (token: string) =>
  tokenBlacklistModel.exists({ token: { $in: [hashToken(token), token] } });

let cachedGoogleClient: { clientId: string; client: OAuth2Client } | null = null;
const getGoogleOAuthClient = (clientId: string): OAuth2Client => {
  if (!cachedGoogleClient || cachedGoogleClient.clientId !== clientId) {
    cachedGoogleClient = { clientId, client: new OAuth2Client(clientId) };
  }
  return cachedGoogleClient.client;
};

class AuthService {
  constructor() { }

  private issueSession = async (res: Response, user: any): Promise<void> => {
    const payload = { id: user._id, role: user.role };
    const accessToken = generateAccessToken(payload);
    const refreshToken = generateRefreshToken(payload);

    await userModel.findByIdAndUpdate(user._id, {
      $set: { refreshTokenHash: hashToken(refreshToken) },
    });

    setAuthCookies(res, accessToken, refreshToken);
  };

  signup = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const data = validation.signupSchema.parse(req.body);
    const normalizedEmail = data.email.trim().toLowerCase();

    const existingUser = await userModel.exists({ email: normalizedEmail });
    if (existingUser) {
      throw new BadRequestException("Email is already registered");
    }

    const hashedPassword = await generatehash({ plaintext: data.password });
    const otp = generateOTP();
    const otpExpiresAt = new Date(Date.now() + 10 * 60 * 1000);

    const userPayload: any = {
      firstName: data.firstName,
      lastName: data.lastName,
      companyName: data.companyName,
      country: data.country,
      email: normalizedEmail,
      password: hashedPassword,
      otp: hashOtp(otp),
      otpExpiresAt,
      isVerified: true, // bypassed
    };
    if (data.phone) {
      userPayload.phone = data.phone;
    }
    const user = await userModel.create(userPayload);

    // Emit event to send email in the background
    // emailEmitter.emit("sendVerificationEmail", data.email, otp);

    await this.issueSession(res, user);

    res.status(201).json({
      message: "User created successfully.",
      user: {
        id: user._id,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        companyName: user.companyName,
        role: user.role,
      },
    });
  };

  verifyEmail = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const data = validation.verifyEmailSchema.parse(req.body);

    const user = await userModel.findOne({ email: data.email });
    if (!user) {
      throw new BadRequestException("Invalid email");
    }

    if (user.isVerified) {
      throw new BadRequestException("Email is already verified");
    }

    if (!user.otpExpiresAt || user.otpExpiresAt < new Date()) {
      throw new BadRequestException("OTP has expired. Please request a new one.");
    }

    const failKey = `otp:verify:fail:${data.email.toLowerCase()}`;
    if (!user.otp || !otpMatches(user.otp, data.otp)) {
      const fails = (memoryCache.get<number>(failKey) || 0) + 1;
      memoryCache.set(failKey, fails, OTP_ATTEMPT_TTL_MS);
      if (fails >= MAX_OTP_ATTEMPTS) {
        user.otp = undefined;
        user.otpExpiresAt = undefined;
        await user.save();
        memoryCache.delete(failKey);
        throw new BadRequestException("Too many invalid OTP attempts. Please request a new OTP.");
      }
      throw new BadRequestException("Invalid OTP");
    }

    memoryCache.delete(failKey);
    user.isVerified = true;
    user.otp = undefined;
    user.otpExpiresAt = undefined;
    await user.save();

    res.status(200).json({
      message: "Email verified successfully. You can now login.",
    });
  };

  login = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const data = validation.loginSchema.parse(req.body);
    const normalizedEmail = data.email.trim().toLowerCase();

    // Per-account lockout (persistent across restarts) — stops distributed brute-force
    // that rotates IPs to bypass the per-IP limiter.
    const lockKey = `login:fail:${hashToken(normalizedEmail)}`;
    const priorFailures = await getCounter(lockKey).catch(() => 0);
    if (priorFailures >= MAX_LOGIN_FAILURES) {
      throw new ApplicationException(
        "Too many failed login attempts for this account. Please try again in 15 minutes or reset your password.",
        429
      );
    }
    const registerFailure = async () => {
      await incrementCounter(lockKey, LOGIN_LOCK_WINDOW_MS).catch(() => {});
    };

    const user = await userModel
      .findOne({ email: normalizedEmail })
      .select("firstName lastName email companyName role password googleId")
      .lean();
    if (!user) {
      await registerFailure();
      throw new BadRequestException("Invalid credentials");
    }

    if (!user.password) {
      if (user.googleId) {
        throw new BadRequestException(
          "This account was registered with Google Sign-In. Please continue with Google or use 'Forgot password?' to set a password."
        );
      }
      await registerFailure();
      throw new BadRequestException("Invalid credentials");
    }

    let isMatch = false;
    try {
      isMatch = await comparehash(data.password, user.password);
    } catch {
      isMatch = false;
    }

    if (!isMatch) {
      await registerFailure();
      throw new BadRequestException("Invalid credentials");
    }

    await resetCounter(lockKey).catch(() => {});
    await this.issueSession(res, user);

    res.status(200).json({
      message: "Login successful",
      user: {
        id: user._id,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        companyName: user.companyName,
        role: user.role,
      },
    });
  };

  forgotPassword = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const data = validation.forgotPasswordSchema.parse(req.body);
    const normalizedEmail = data.email.toLowerCase();

    const user = await userModel.findOne({ email: normalizedEmail });
    if (!user) {
      // Uniform 200 response prevents account enumeration
      res.status(200).json({
        message: "If the email exists, an OTP has been sent.",
      });
      return;
    }

    const cooldownKey = `otp:cooldown:${normalizedEmail}`;
    if (memoryCache.get<boolean>(cooldownKey)) {
      res.status(200).json({
        message: "If the email exists, an OTP has been sent.",
      });
      return;
    }

    const otp = generateOTP();
    const otpExpiresAt = new Date(Date.now() + 10 * 60 * 1000);

    user.otp = hashOtp(otp);
    user.otpExpiresAt = otpExpiresAt;
    await user.save();

    memoryCache.set(cooldownKey, true, OTP_COOLDOWN_MS);
    memoryCache.delete(`otp:reset:fail:${normalizedEmail}`);

    emailEmitter.emit("sendResetPasswordEmail", user.email, otp);

    res.status(200).json({
      message: "If the email exists, an OTP has been sent.",
    });
  };

  verifyResetOtp = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const data = validation.verifyResetOtpSchema.parse(req.body);
    const normalizedEmail = data.email.toLowerCase();

    const user = await userModel.findOne({ email: normalizedEmail });
    if (!user) {
      throw new BadRequestException("Invalid email or OTP");
    }

    if (
      !user.otp ||
      user.otp.startsWith("RST:") ||
      !user.otpExpiresAt ||
      user.otpExpiresAt < new Date()
    ) {
      throw new BadRequestException("OTP has expired or was already used. Please request a new one.");
    }

    const failKey = `otp:reset:fail:${normalizedEmail}`;
    if (!otpMatches(user.otp, data.otp)) {
      const fails = (memoryCache.get<number>(failKey) || 0) + 1;
      memoryCache.set(failKey, fails, OTP_ATTEMPT_TTL_MS);
      if (fails >= MAX_OTP_ATTEMPTS) {
        user.otp = undefined;
        user.otpExpiresAt = undefined;
        await user.save();
        memoryCache.delete(failKey);
        throw new BadRequestException(
          "Too many invalid OTP attempts. OTP invalidated — please request a new one."
        );
      }
      throw new BadRequestException("Invalid OTP code");
    }

    memoryCache.delete(failKey);

    // Burn the 6-digit OTP immediately and issue a single-use 256-bit resetToken valid for 10 minutes
    const resetToken = crypto.randomBytes(32).toString("hex");
    user.otp = `RST:${hashToken(resetToken)}`;
    user.otpExpiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await user.save();

    res.status(200).json({
      message: "OTP verified successfully. You may now set your new password.",
      resetToken,
    });
  };

  resetPassword = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const data = validation.resetPasswordSchema.parse(req.body);
    const normalizedEmail = data.email.toLowerCase();

    const user = await userModel.findOne({ email: normalizedEmail });
    if (!user) {
      throw new BadRequestException("Invalid email or reset session");
    }

    if (!user.otp || !user.otpExpiresAt || user.otpExpiresAt < new Date()) {
      throw new BadRequestException("Reset session has expired. Please request a new OTP.");
    }

    const failKey = `otp:reset:fail:${normalizedEmail}`;

    if (data.resetToken) {
      const expectedStored = `RST:${hashToken(data.resetToken)}`;
      if (!user.otp.startsWith("RST:") || !safeStringEqual(user.otp, expectedStored)) {
        throw new BadRequestException("Invalid or expired reset session. Please verify a new OTP.");
      }
    } else if (data.otp) {
      if (user.otp.startsWith("RST:") || !otpMatches(user.otp, data.otp)) {
        const fails = (memoryCache.get<number>(failKey) || 0) + 1;
        memoryCache.set(failKey, fails, OTP_ATTEMPT_TTL_MS);
        if (fails >= MAX_OTP_ATTEMPTS) {
          user.otp = undefined;
          user.otpExpiresAt = undefined;
          await user.save();
          memoryCache.delete(failKey);
          throw new BadRequestException(
            "Too many invalid OTP attempts. OTP invalidated — please request a new one."
          );
        }
        throw new BadRequestException("Invalid email or OTP");
      }
    } else {
      throw new BadRequestException("Reset token is required");
    }

    memoryCache.delete(failKey);
    const hashedPassword = await generatehash({ plaintext: data.newPassword });
    user.password = hashedPassword;
    user.otp = undefined;
    user.otpExpiresAt = undefined;
    // Invalidate existing refresh sessions upon password reset
    user.refreshTokenHash = undefined;
    await user.save();
    memoryCache.delete(`auth:user:${String(user._id)}`);

    // Password reset also lifts any login lockout on this account
    await resetCounter(`login:fail:${hashToken(normalizedEmail)}`).catch(() => {});

    res.status(200).json({
      message: "Password reset successfully. You can now login.",
    });
  };

  refresh = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const refreshToken = getRefreshTokenFromCookie(req);
    if (!refreshToken) {
      clearAuthCookies(res);
      throw new ApplicationException("Refresh session missing, please login again", 401);
    }

    // Verify JWT signature & expiry synchronously BEFORE hitting MongoDB
    let decoded: any;
    try {
      decoded = verifyRefreshToken(refreshToken);
    } catch {
      clearAuthCookies(res);
      throw new ApplicationException("Invalid or expired refresh session", 401);
    }

    const [blacklisted, user] = await Promise.all([
      isTokenBlacklisted(refreshToken),
      userModel
        .findById(decoded.id)
        .select("firstName lastName email companyName role +refreshTokenHash")
        .lean(),
    ]);

    if (blacklisted) {
      clearAuthCookies(res);
      throw new ApplicationException("Refresh token has been revoked", 401);
    }

    if (!user || !user.refreshTokenHash) {
      clearAuthCookies(res);
      throw new ApplicationException("Session no longer valid, please login again", 401);
    }

    // Reuse detection: if presented refresh token does not match the active hash in DB,
    // revoke the entire session immediately.
    const incomingHash = hashToken(refreshToken);
    if (user.refreshTokenHash !== incomingHash) {
      await userModel.findByIdAndUpdate(user._id, {
        $unset: { refreshTokenHash: 1 },
      });
      clearAuthCookies(res);
      throw new ApplicationException("Session compromised or already rotated, please login again", 401);
    }

    // Blacklist old refresh token & issue brand-new rotated pair
    await Promise.all([blacklistToken(refreshToken), this.issueSession(res, user)]);

    res.status(200).json({
      message: "Session refreshed",
      user: {
        id: user._id,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        companyName: user.companyName,
        role: user.role,
      },
    });
  };

  logout = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const accessToken = getAccessTokenFromCookie(req);
    const refreshToken = getRefreshTokenFromCookie(req);

    const ops: Promise<any>[] = [];

    if (accessToken) {
      memoryCache.set(`auth:bl:${hashToken(accessToken)}`, true, 16 * 60 * 1000);
      ops.push(blacklistToken(accessToken));
    }

    if (refreshToken) {
      ops.push(blacklistToken(refreshToken));
      try {
        const decoded: any = verifyRefreshToken(refreshToken);
        if (decoded?.id) {
          memoryCache.delete(`auth:user:${String(decoded.id)}`);
          ops.push(
            userModel
              .findByIdAndUpdate(decoded.id, { $unset: { refreshTokenHash: 1 } })
              .catch(() => {})
          );
        }
      } catch {
        // ignore expired refresh token during logout
      }
    }

    if (ops.length > 0) {
      await Promise.all(ops);
    }

    clearAuthCookies(res);

    res.status(200).json({
      message: "Logged out successfully.",
    });
  };

  googleAuth = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const data = validation.googleAuthSchema.parse(req.body);
    const googleClientId = (process.env.GOOGLE_CLIENT_ID || "").trim();

    if (!googleClientId) {
      throw new BadRequestException("GOOGLE_CLIENT_ID is not configured on the server");
    }

    const googleClient = getGoogleOAuthClient(googleClientId);
    let ticket;
    try {
      ticket = await googleClient.verifyIdToken({
        idToken: data.idToken,
        audience: googleClientId,
      });
    } catch (err: any) {
      console.warn(`[Google Auth] Token verification failed: ${err?.message || "unknown"}`);
      throw new BadRequestException("Google sign-in failed. Please try again.");
    }

    const payload = ticket.getPayload();
    if (!payload) {
      throw new BadRequestException("Invalid Google token");
    }

    const { email, email_verified, given_name, family_name, sub } = payload;

    if (!email) {
      throw new BadRequestException("Email not provided from Google");
    }

    if (email_verified === false) {
      throw new BadRequestException("Google account email is not verified");
    }

    const normalizedEmail = email.trim().toLowerCase();
    let user = await userModel.findOne({ email: normalizedEmail });

    if (!user) {
      // Create a new user
      user = await userModel.create({
        firstName: given_name || "User",
        lastName: family_name || "Member",
        companyName: "N/A",
        country: "N/A",
        email: normalizedEmail,
        googleId: sub,
        isVerified: true,
      });
    } else {
      if (!user.googleId) {
        user.googleId = sub;
        await user.save();
      }
    }

    await this.issueSession(res, user);

    res.status(200).json({
      message: "Google login successful",
      user: {
        id: user._id,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        companyName: user.companyName,
        role: user.role,
      },
    });
  };

  getMe = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const userId = (req as any).user._id;
    const user = await userModel
      .findById(userId)
      .select("-password -otp -otpExpiresAt -cardToken -refreshTokenHash")
      .populate("purchasedPackages")
      .lean();
    if (!user) {
      throw new BadRequestException("User not found");
    }
    res.status(200).json({ user });
  };

  updateMe = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const userId = (req as any).user._id;
    const data = validation.updateMeSchema.parse(req.body || {});
    const update: Record<string, any> = {};

    if (typeof data.firstName === "string" && data.firstName.trim()) {
      update.firstName = data.firstName.trim();
    }
    if (typeof data.lastName === "string" && data.lastName.trim()) {
      update.lastName = data.lastName.trim();
    }
    if (typeof data.companyName === "string" && data.companyName.trim()) {
      update.companyName = data.companyName.trim();
    }
    if (typeof data.country === "string" && data.country.trim()) {
      update.country = data.country.trim();
    }
    if (typeof data.phone === "string") {
      update.phone = data.phone.trim();
    }
    if (typeof data.avatarUrl === "string") {
      const trimmed = data.avatarUrl.trim();
      if (!isSafeRasterImageSource(trimmed, 350_000)) {
        throw new BadRequestException(
          "Invalid avatar image. Only JPEG, PNG, or WebP images up to 350 KB (or HTTPS URLs) are permitted."
        );
      }
      update.avatarUrl = trimmed;
    }

    const user = await userModel
      .findByIdAndUpdate(userId, { $set: update }, { returnDocument: "after", runValidators: true })
      .select("-password -otp -otpExpiresAt -cardToken -refreshTokenHash");

    if (!user) {
      throw new BadRequestException("User not found");
    }
    memoryCache.delete(`auth:user:${String(userId)}`);

    res.status(200).json({ message: "Profile updated successfully", user });
  };

  changePassword = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const userId = (req as any).user._id;
    const { currentPassword, newPassword, confirmPassword } = req.body || {};

    if (!currentPassword || !newPassword) {
      throw new BadRequestException("Current and new password are required");
    }
    if (confirmPassword && newPassword !== confirmPassword) {
      throw new BadRequestException("Passwords do not match");
    }
    if (!/^(?=.*\d)(?=.*[a-z])(?=.*[A-Z]).{8,}$/.test(newPassword)) {
      throw new BadRequestException(
        "Password must be at least 8 characters with uppercase, lowercase, and a number"
      );
    }

    const user = await userModel.findById(userId);
    if (!user || !user.password) {
      throw new BadRequestException("User not found");
    }

    const isMatch = await comparehash(currentPassword, user.password);
    if (!isMatch) {
      throw new BadRequestException("Current password is incorrect");
    }

    user.password = await generatehash({ plaintext: newPassword });
    user.refreshTokenHash = undefined;
    await user.save();

    const oldAccessToken = getAccessTokenFromCookie(req);
    const oldRefreshToken = getRefreshTokenFromCookie(req);
    const revokeOps: Promise<any>[] = [];
    if (oldAccessToken) {
      memoryCache.set(`auth:bl:${hashToken(oldAccessToken)}`, true, 16 * 60 * 1000);
      revokeOps.push(blacklistToken(oldAccessToken));
    }
    if (oldRefreshToken) {
      revokeOps.push(blacklistToken(oldRefreshToken));
    }
    if (revokeOps.length > 0) {
      await Promise.all(revokeOps);
    }

    memoryCache.delete(`auth:user:${String(userId)}`);
    await this.issueSession(res, user);

    res.status(200).json({ message: "Password updated successfully" });
  };
}

export const authservice = new AuthService();