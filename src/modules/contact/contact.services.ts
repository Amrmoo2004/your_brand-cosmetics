import { Request, Response, NextFunction } from "express";
import { contactMessageModel } from "../DB/models/contactMessage.model.js";
import { sendemails } from "../../utilites/emails/nodemailer.js";
import * as validation from "./contact.validation.js";

const INQUIRY_LABELS: Record<string, string> = {
  general: "General Inquiry",
  sales: "Sales Inquiry",
  demo: "Demo Request",
  support: "Customer Support",
  enterprise: "Enterprise Solutions",
};

function escapeHtml(str: string): string {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

class ContactService {
  submit = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = validation.createContactSchema.parse(req.body);

      const saved = await contactMessageModel.create(data);

      const supportEmail =
        process.env.SUPPORT_EMAIL || "support@yourbrandformulator.com";
      const inquiryLabel = INQUIRY_LABELS[data.inquiryType] || data.inquiryType;
      const fullName = `${data.firstName} ${data.lastName}`.trim();

      // Notify support team
      sendemails({
        to: supportEmail,
        subject: `[${inquiryLabel}] New Contact Message from ${fullName}`,
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #151C27;">
            <div style="background: #003B1B; color: #ffffff; padding: 20px 24px; border-radius: 10px 10px 0 0;">
              <h2 style="margin: 0; font-size: 20px;">New Contact Inquiry — ${escapeHtml(inquiryLabel)}</h2>
            </div>
            <div style="border: 1px solid #E5EAE7; border-top: none; padding: 24px; border-radius: 0 0 10px 10px;">
              <p><strong>Name:</strong> ${escapeHtml(fullName)}</p>
              <p><strong>Email:</strong> <a href="mailto:${escapeHtml(data.email)}">${escapeHtml(data.email)}</a></p>
              <p><strong>Company:</strong> ${escapeHtml(data.company || "—")}</p>
              <p><strong>Inquiry Type:</strong> ${escapeHtml(inquiryLabel)}</p>
              <hr style="border: none; border-top: 1px solid #E5EAE7; margin: 16px 0;" />
              <p><strong>Message:</strong></p>
              <p style="white-space: pre-wrap; line-height: 1.6;">${escapeHtml(data.message)}</p>
            </div>
          </div>
        `,
      }).catch((err) => {
        console.error("Failed to send support notification email:", err);
      });

      // Auto-reply confirmation to sender
      sendemails({
        to: data.email,
        subject: `We received your ${inquiryLabel} — Your Brand Formulator`,
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #151C27;">
            <div style="background: #003B1B; color: #ffffff; padding: 20px 24px; border-radius: 10px 10px 0 0;">
              <h2 style="margin: 0; font-size: 20px;">Thank you for contacting Your Brand Formulator</h2>
            </div>
            <div style="border: 1px solid #E5EAE7; border-top: none; padding: 24px; border-radius: 0 0 10px 10px;">
              <p>Hi ${escapeHtml(data.firstName)},</p>
              <p>We have received your <strong>${escapeHtml(inquiryLabel)}</strong> and our team will respond within 12–24 business hours.</p>
              <p style="margin-top: 20px; color: #5C6F64; font-size: 13px;">
                Need urgent assistance? Reply to <a href="mailto:${escapeHtml(supportEmail)}">${escapeHtml(supportEmail)}</a>.
              </p>
            </div>
          </div>
        `,
      }).catch((err) => {
        console.error("Failed to send contact auto-reply email:", err);
      });

      res.status(201).json({
        message: "Your message has been sent successfully. Our team will get back to you within 24 business hours.",
        contact: saved,
      });
    } catch (error) {
      next(error);
    }
  };

  getAll = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const messages = await contactMessageModel
        .find()
        .sort({ createdAt: -1 })
        .lean();

      res.status(200).json({
        message: "Contact messages retrieved successfully",
        count: messages.length,
        messages,
      });
    } catch (error) {
      next(error);
    }
  };
}

export const contactService = new ContactService();
