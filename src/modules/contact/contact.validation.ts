import { z } from "zod";

export const createContactSchema = z.object({
  firstName: z.string().trim().min(1, "First name is required").max(100),
  lastName: z.string().trim().min(1, "Last name is required").max(100),
  email: z.string().trim().email("Please provide a valid email address"),
  company: z.string().trim().max(150).optional().default(""),
  inquiryType: z
    .enum(["general", "sales", "demo", "support", "enterprise"])
    .optional()
    .default("general"),
  message: z.string().trim().min(5, "Message must be at least 5 characters").max(5000),
});
