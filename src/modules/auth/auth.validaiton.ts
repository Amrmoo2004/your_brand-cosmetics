import { z } from "zod";
import { zodSafeRasterImage } from "../../utilites/security/inputGuards.js";

export const generalFields = {
    firstName: z.string().min(2).max(20),
    lastName: z.string().min(2).max(20),
    companyName: z.string().min(2).max(50),
    country: z.string().min(2).max(50),
        
    email: z.string().email({
        message: "valid email must be like to example@domain.com",
    }),
    
    password: z
        .string()
        .regex(/^(?=.*\d)(?=.*[a-z])(?=.*[A-Z])(?=.*[a-zA-Z]).{8,}$/, {
            message: "Password must contain at least one number, one lowercase, one uppercase letter, and be at least 8 characters long"
        }),
        
    confirmPassword: z.string(),
    
    phone: z.string().optional(),
};

export const signupSchema = z.object({
    firstName: generalFields.firstName,
    lastName: generalFields.lastName,
    companyName: generalFields.companyName,
    country: generalFields.country,
    email: generalFields.email,
    password: generalFields.password,
    confirmPassword: generalFields.confirmPassword,
    phone: generalFields.phone,
}).superRefine((data, ctx) => {
  if (data.password !== data.confirmPassword) {
    ctx.addIssue({
      code: "custom",
      message: "Passwords do not match",
      path: ["confirmPassword"],
    });
  }
});

export const loginSchema = z.object({
    email: generalFields.email,
    password: z.string().min(1, "Password is required"),
});

export const verifyEmailSchema = z.object({
    email: generalFields.email,
    otp: z.string().length(6, 'OTP must be exactly 6 characters long'),
});

export const forgotPasswordSchema = z.object({
    email: generalFields.email,
});

export const verifyResetOtpSchema = z.object({
    email: generalFields.email,
    otp: z
      .string()
      .trim()
      .regex(/^\d{6}$/, "OTP must be a 6-digit numeric code"),
});

export const resetPasswordSchema = z.object({
    email: generalFields.email,
    resetToken: z.string().trim().min(32).max(256).optional(),
    otp: z.string().trim().length(6, "OTP must be exactly 6 characters long").optional(),
    newPassword: generalFields.password,
    confirmPassword: generalFields.confirmPassword,
}).superRefine((data, ctx) => {
  if (!data.resetToken && !data.otp) {
    ctx.addIssue({
      code: "custom",
      message: "Verified reset token is required. Please verify your OTP first.",
      path: ["resetToken"],
    });
  }
  if (data.newPassword !== data.confirmPassword) {
    ctx.addIssue({
      code: "custom",
      message: "Passwords do not match",
      path: ["confirmPassword"],
    });
  }
});

export const googleAuthSchema = z.object({
    idToken: z.string({
        message: "idToken is required"
    }).min(10).max(4096),
});

export const updateMeSchema = z
  .object({
    firstName: z.string().trim().min(1, "First name cannot be empty").max(50).optional(),
    lastName: z.string().trim().max(50).optional(),
    companyName: z.string().trim().max(100).optional(),
    country: z.string().trim().max(80).optional(),
    phone: z.string().trim().max(40).optional(),
    avatarUrl: zodSafeRasterImage(350_000).optional(),
  })
  .strict();

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Current password is required").max(200),
    newPassword: generalFields.password,
    confirmPassword: z.string().optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.confirmPassword !== undefined && data.newPassword !== data.confirmPassword) {
      ctx.addIssue({
        code: "custom",
        message: "Passwords do not match",
        path: ["confirmPassword"],
      });
    }
  });
