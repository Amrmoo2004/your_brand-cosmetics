import { EventEmitter } from "events";
import { sendemails } from "../emails/nodemailer.js";
import {
    htmlTemplate,
    invoiceEmailTemplate,
    InvoiceEmailParams,
    newBlogEmailTemplate,
} from "../emails/emailTemplate.js";
import { buildUnsubscribeUrl } from "../emails/unsubscribeToken.js";
import { userModel } from "../../modules/DB/models/user.model.js";
import { newsletterModel } from "../../modules/DB/models/newsletter.model.js";

export const emailEmitter = new EventEmitter();

// المستمع الأول: إرسال كود التفعيل عند التسجيل
emailEmitter.on("sendVerificationEmail", async (email: string, otp: string) => {
    try {
        const emailHtml = htmlTemplate({
            title: "Welcome to YOUR BRAND COSMETICS!",
            message: "Thank you for signing up. Please use the following OTP to verify your email address. This code is valid for 10 minutes.",
            code: otp
        });
        
        await sendemails({
            to: email,
            subject: "Verify your email address",
            html: emailHtml
        });
        console.log(`[Event] Verification email sent successfully to ${email}`);
    } catch (error) {
        console.error(`[Event] Failed to send verification email to ${email}:`, error);
    }
});

// المستمع الثاني: إرسال كود استعادة كلمة المرور
emailEmitter.on("sendResetPasswordEmail", async (email: string, otp: string) => {
    try {
        const emailHtml = htmlTemplate({
            title: "Password Reset Request",
            message: "We received a request to reset your password. Use the following OTP to reset it. This code is valid for 10 minutes.",
            code: otp
        });
        
        await sendemails({
            to: email,
            subject: "Password Reset OTP",
            html: emailHtml
        });
        console.log(`[Event] Reset password email sent successfully to ${email}`);
    } catch (error) {
        console.error(`[Event] Failed to send reset password email to ${email}:`, error);
    }
});

// المستمع الثالث: إرسال فاتورة الدفع والاشتراك بعد إتمام الشراء بنجاح
emailEmitter.on("sendInvoiceEmail", async (params: InvoiceEmailParams) => {
    try {
        const emailHtml = invoiceEmailTemplate(params);
        await sendemails({
            to: params.customerEmail,
            subject: `Payment Receipt — ${params.packageName} (${params.orderId})`,
            html: emailHtml,
        });
        console.log(`[Event] Invoice email sent successfully to ${params.customerEmail} for order ${params.orderId}`);
    } catch (error) {
        console.error(`[Event] Failed to send invoice email to ${params.customerEmail}:`, error);
    }
});

// المستمع الرابع: إرسال إشعار بريد إلكتروني لجميع المستخدمين المسجلين عند نشر مقال جديد
emailEmitter.on("sendNewBlogNotification", async (blog: any) => {
    try {
        if (!blog || blog.status !== "published") return;

        const [users, subscribers] = await Promise.all([
            userModel
                .find({
                    email: { $exists: true, $ne: "" },
                    emailNotificationsEnabled: { $ne: false },
                })
                .select("email")
                .lean(),
            newsletterModel
                .find({
                    email: { $exists: true, $ne: "" },
                    unsubscribed: { $ne: true },
                })
                .select("email")
                .lean(),
        ]);

        // Exclude anyone who explicitly opted out in either collection
        const [optedOutUsers, optedOutSubs] = await Promise.all([
            userModel.find({ emailNotificationsEnabled: false }).select("email").lean(),
            newsletterModel.find({ unsubscribed: true }).select("email").lean(),
        ]);
        const optedOutSet = new Set<string>();
        for (const u of optedOutUsers) {
            if (u?.email) optedOutSet.add(String(u.email).trim().toLowerCase());
        }
        for (const s of optedOutSubs) {
            if (s?.email) optedOutSet.add(String(s.email).trim().toLowerCase());
        }

        const recipientSet = new Set<string>();
        for (const u of users) {
            if (u?.email) recipientSet.add(String(u.email).trim().toLowerCase());
        }
        for (const s of subscribers) {
            if (s?.email) recipientSet.add(String(s.email).trim().toLowerCase());
        }

        const recipients = Array.from(recipientSet).filter(
            (e) => e.includes("@") && !optedOutSet.has(e)
        );
        if (recipients.length === 0) {
            console.log("[Event] No recipients found for new blog notification.");
            return;
        }

        const frontendBase = (
            process.env.FRONTEND_URL || "https://yourbrandformulator.com"
        ).replace(/\/$/, "");
        const slugOrId = blog.slug || String(blog._id || "");
        const articleUrl = `${frontendBase}/dashboard/article/${encodeURIComponent(slugOrId)}`;
        const title = blog.titleEn || blog.titleAr || "New Article";
        const excerpt = blog.excerptEn || blog.excerptAr || "";

        // Send personalized emails with one-click signed Unsubscribe link in small concurrent chunks
        const concurrency = 5;
        let sentCount = 0;
        for (let i = 0; i < recipients.length; i += concurrency) {
            const chunk = recipients.slice(i, i + concurrency);
            const results = await Promise.allSettled(
                chunk.map((recipientEmail) => {
                    const unsubscribeUrl = buildUnsubscribeUrl(recipientEmail);
                    const emailHtml = newBlogEmailTemplate({
                        title,
                        excerpt,
                        category: blog.category,
                        authorName: blog.authorName,
                        readTimeMinutes: blog.readTimeMinutes,
                        articleUrl,
                        coverImageUrl: blog.coverImage,
                        unsubscribeUrl,
                    });
                    return sendemails({
                        to: recipientEmail,
                        subject: `New Article: ${title}`,
                        html: emailHtml,
                        headers: {
                            "List-Unsubscribe": `<${unsubscribeUrl}>`,
                            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
                        },
                    });
                })
            );
            sentCount += results.filter((r) => r.status === "fulfilled").length;
        }

        console.log(
            `[Event] New blog notification sent to ${sentCount}/${recipients.length} recipient(s) for "${title}"`
        );
    } catch (error) {
        console.error("[Event] Failed to send new blog notification:", error);
    }
});
