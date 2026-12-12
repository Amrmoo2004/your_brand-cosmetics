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

const generateOTP = () => Math.floor(100000 + Math.random() * 900000).toString();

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

    const existingUser = await userModel.findOne({ email: data.email });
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
      email: data.email,
      password: hashedPassword,
      otp,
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

    if (user.otp !== data.otp) {
      throw new BadRequestException("Invalid OTP");
    }

    if (!user.otpExpiresAt || user.otpExpiresAt < new Date()) {
      throw new BadRequestException("OTP has expired. Please request a new one.");
    }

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

    const user = await userModel.findOne({ email: data.email });
    if (!user) {
      throw new BadRequestException("Invalid credentials");
    }

    // if (!user.isVerified) {
    //   throw new BadRequestException("Please verify your email first before logging in.");
    // }

    const isMatch = await comparehash(data.password, user.password!);
    if (!isMatch) {
      throw new BadRequestException("Invalid credentials");
    }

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

    const user = await userModel.findOne({ email: data.email });
    if (!user) {
      throw new BadRequestException("If the email exists, an OTP will be sent.");
    }

    const otp = generateOTP();
    const otpExpiresAt = new Date(Date.now() + 10 * 60 * 1000);

    user.otp = otp;
    user.otpExpiresAt = otpExpiresAt;
    await user.save();

    emailEmitter.emit("sendResetPasswordEmail", user.email, otp);

    res.status(200).json({
      message: "If the email exists, an OTP has been sent.",
    });
  };

  resetPassword = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const data = validation.resetPasswordSchema.parse(req.body);

    const user = await userModel.findOne({ email: data.email });
    if (!user) {
      throw new BadRequestException("Invalid email or OTP");
    }

    if (user.otp !== data.otp) {
      throw new BadRequestException("Invalid OTP");
    }

    if (!user.otpExpiresAt || user.otpExpiresAt < new Date()) {
      throw new BadRequestException("OTP has expired. Please request a new one.");
    }

    const hashedPassword = await generatehash({ plaintext: data.newPassword });
    user.password = hashedPassword;
    user.otp = undefined;
    user.otpExpiresAt = undefined;
    await user.save();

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

    const blacklisted = await tokenBlacklistModel.findOne({ token: refreshToken });
    if (blacklisted) {
      clearAuthCookies(res);
      throw new ApplicationException("Refresh token has been revoked", 401);
    }

    let decoded: any;
    try {
      decoded = verifyRefreshToken(refreshToken);
    } catch {
      clearAuthCookies(res);
      throw new ApplicationException("Invalid or expired refresh session", 401);
    }

    const user = await userModel.findById(decoded.id).select("+refreshTokenHash");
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
    await tokenBlacklistModel.create({ token: refreshToken }).catch(() => {});
    await this.issueSession(res, user);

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

    if (accessToken) {
      memoryCache.set(`auth:bl:${accessToken}`, true, 16 * 60 * 1000);
      const exists = await tokenBlacklistModel.findOne({ token: accessToken });
      if (!exists) {
        await tokenBlacklistModel.create({ token: accessToken }).catch(() => {});
      }
    }

    if (refreshToken) {
      const exists = await tokenBlacklistModel.findOne({ token: refreshToken });
      if (!exists) {
        await tokenBlacklistModel.create({ token: refreshToken }).catch(() => {});
      }
      try {
        const decoded: any = verifyRefreshToken(refreshToken);
        if (decoded?.id) {
          await userModel.findByIdAndUpdate(decoded.id, {
            $unset: { refreshTokenHash: 1 },
          });
        }
      } catch {
        // ignore expired refresh token during logout
      }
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

    const googleClient = new OAuth2Client(googleClientId);
    let ticket;
    try {
      ticket = await googleClient.verifyIdToken({
        idToken: data.idToken,
        audience: googleClientId,
      });
    } catch (err: any) {
      throw new BadRequestException(`Google token verification failed: ${err?.message || "invalid token"}`);
    }

    const payload = ticket.getPayload();
    if (!payload) {
      throw new BadRequestException("Invalid Google token");
    }

    const { email, given_name, family_name, sub } = payload;

    if (!email) {
      throw new BadRequestException("Email not provided from Google");
    }

    let user = await userModel.findOne({ email });

    if (!user) {
      // Create a new user
      user = await userModel.create({
        firstName: given_name || "User",
        lastName: family_name || "Member",
        companyName: "N/A",
        country: "N/A",
        email,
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
      .select("-password -otp -otpExpiresAt -cardToken")
      .populate("purchasedPackages");
    if (!user) {
      throw new BadRequestException("User not found");
    }
    res.status(200).json({ user });
  };

  updateMe = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const userId = (req as any).user._id;
    const { firstName, lastName, companyName, country, phone, avatarUrl } = req.body || {};
    const update: Record<string, any> = {};
    if (typeof firstName === "string" && firstName.trim()) update.firstName = firstName.trim();
    if (typeof lastName === "string" && lastName.trim()) update.lastName = lastName.trim();
    if (typeof companyName === "string" && companyName.trim()) update.companyName = companyName.trim();
    if (typeof country === "string" && country.trim()) update.country = country.trim();
    if (typeof phone === "string") update.phone = phone.trim();
    if (typeof avatarUrl === "string") {
      const trimmed = avatarUrl.trim();
      if (
        trimmed === "" ||
        ((trimmed.startsWith("data:image/") || trimmed.startsWith("https://")) &&
          trimmed.length <= 450000)
      ) {
        update.avatarUrl = trimmed;
      }
    }

    const user = await userModel
      .findByIdAndUpdate(userId, { $set: update }, { returnDocument: "after" })
      .select("-password -otp -otpExpiresAt -cardToken");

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
    await user.save();

    res.status(200).json({ message: "Password updated successfully" });
  };
}

export const authservice = new AuthService();