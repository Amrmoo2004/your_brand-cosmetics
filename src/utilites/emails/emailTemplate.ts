export interface EmailTemplateParams {
    title: string;
    message: string;
    code?: string;
}

export interface InvoiceEmailParams {
    customerName: string;
    customerEmail: string;
    orderId: string;
    transactionId?: string;
    packageName: string;
    amount: number;
    currency: string;
    paymentMethod?: string;
    cardLastFour?: string;
    paidAt: Date;
    subscriptionEndDate: Date;
}

export interface NewBlogEmailParams {
    title: string;
    excerpt?: string;
    category?: string;
    authorName?: string;
    readTimeMinutes?: number;
    articleUrl: string;
    coverImageUrl?: string;
    unsubscribeUrl?: string;
}

const escapeHtml = (value: string): string =>
    String(value || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");

export const htmlTemplate = ({ title, message, code }: EmailTemplateParams): string => {
    return `
    <!DOCTYPE html>
    <html lang="en">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>${title}</title>
    </head>
    <body style="margin:0;padding:0;background-color:#F4FBF6;font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#F4FBF6;padding:36px 16px;">
            <tr>
                <td align="center">
                    <table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background:#FFFFFF;border-radius:16px;overflow:hidden;border:1px solid #DCEEE1;box-shadow:0 10px 30px rgba(0,59,27,0.06);">
                        <tr>
                            <td style="background:linear-gradient(135deg,#004A25 0%,#002B14 100%);padding:28px 32px;text-align:center;">
                                <p style="margin:0 0 6px 0;font-size:11px;letter-spacing:2.5px;text-transform:uppercase;color:#B1F2BE;font-weight:700;">YOUR BRAND COSMETICS</p>
                                <h1 style="margin:0;font-family:Georgia,'Times New Roman',serif;font-size:24px;font-weight:700;color:#FFFFFF;">${title}</h1>
                            </td>
                        </tr>
                        <tr>
                            <td style="padding:36px 32px;text-align:center;color:#2D3A32;line-height:1.7;">
                                <p style="margin:0 0 20px 0;font-size:15px;">${message}</p>
                                ${code ? `<div style="display:inline-block;background-color:#F1FBF1;padding:16px 34px;font-size:30px;font-weight:700;letter-spacing:8px;color:#003B1B;border:2px dashed #004A25;border-radius:12px;margin:12px 0 24px 0;">${code}</div>` : ""}
                                <p style="margin:12px 0 0 0;font-size:13px;color:#6B7280;">If you didn't request this, you can safely ignore this email.</p>
                            </td>
                        </tr>
                        <tr>
                            <td style="background-color:#F8FCF9;padding:18px 24px;text-align:center;font-size:12px;color:#6B7280;border-top:1px solid #E5EFE8;">
                                &copy; ${new Date().getFullYear()} Your Brand Cosmetics. All rights reserved.
                            </td>
                        </tr>
                    </table>
                </td>
            </tr>
        </table>
    </body>
    </html>
    `;
};

export const invoiceEmailTemplate = (params: InvoiceEmailParams): string => {
    const formattedDate = new Date(params.paidAt).toLocaleDateString("en-US", {
        year: "numeric",
        month: "long",
        day: "numeric",
    });
    const formattedExpiry = new Date(params.subscriptionEndDate).toLocaleDateString("en-US", {
        year: "numeric",
        month: "long",
        day: "numeric",
    });
    const formattedAmount = escapeHtml(
        `${params.currency || "EGP"} ${Number(params.amount || 0).toFixed(2)}`
    );
    const methodLabel = escapeHtml(
        params.cardLastFour
            ? `${params.paymentMethod || "Card"} •••• ${params.cardLastFour}`
            : params.paymentMethod || "Kashier Online Payment"
    );
    const safeCustomerName = escapeHtml(params.customerName || "Valued Customer");
    const safeCustomerEmail = escapeHtml(params.customerEmail || "");
    const safeOrderId = escapeHtml(params.orderId || "");
    const safePackageName = escapeHtml(params.packageName || "Subscription Plan");
    const safeTransactionId = params.transactionId ? escapeHtml(params.transactionId) : "";

    return `
    <!DOCTYPE html>
    <html lang="en">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Payment Receipt — Your Brand Cosmetics</title>
    </head>
    <body style="margin:0;padding:0;background-color:#F4FBF6;font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1F2937;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#F4FBF6;padding:36px 14px;">
            <tr>
                <td align="center">
                    <table role="presentation" width="620" cellspacing="0" cellpadding="0" style="max-width:620px;width:100%;background:#FFFFFF;border-radius:18px;overflow:hidden;border:1px solid #DCEEE1;box-shadow:0 14px 36px rgba(0,59,27,0.08);">

                        <!-- Top Brand Banner -->
                        <tr>
                            <td style="background:linear-gradient(135deg,#004A25 0%,#002B14 100%);padding:34px 36px;text-align:left;">
                                <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                                    <tr>
                                        <td>
                                            <p style="margin:0 0 6px 0;font-size:11px;letter-spacing:2.5px;text-transform:uppercase;color:#B1F2BE;font-weight:700;">YOUR BRAND COSMETICS</p>
                                            <h1 style="margin:0;font-family:Georgia,'Times New Roman',serif;font-size:26px;font-weight:700;color:#FFFFFF;">Payment Receipt</h1>
                                        </td>
                                        <td align="right" valign="middle">
                                            <span style="display:inline-block;background-color:rgba(109,242,173,0.18);border:1px solid #6DF2AD;color:#B1F2BE;font-size:11px;font-weight:700;letter-spacing:1.4px;text-transform:uppercase;padding:6px 14px;border-radius:999px;">PAID &#10003;</span>
                                        </td>
                                    </tr>
                                </table>
                            </td>
                        </tr>

                        <!-- Greeting -->
                        <tr>
                            <td style="padding:32px 36px 20px 36px;">
                                <p style="margin:0 0 8px 0;font-size:16px;font-weight:600;color:#003B1B;">Hello ${safeCustomerName},</p>
                                <p style="margin:0;font-size:14px;line-height:1.65;color:#4B5563;">
                                    Thank you for subscribing to <strong>Your Brand Cosmetics</strong>. Your payment has been confirmed and your laboratory access is now active.
                                </p>
                            </td>
                        </tr>

                        <!-- Invoice Metadata Grid -->
                        <tr>
                            <td style="padding:0 36px 24px 36px;">
                                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#F8FCF9;border:1px solid #E3EFE6;border-radius:12px;">
                                    <tr>
                                        <td style="padding:16px 20px;width:50%;vertical-align:top;border-bottom:1px solid #E3EFE6;">
                                            <p style="margin:0 0 4px 0;font-size:10px;text-transform:uppercase;letter-spacing:1.2px;color:#6B7280;font-weight:700;">Invoice / Order ID</p>
                                            <p style="margin:0;font-size:13px;font-weight:600;color:#111827;word-break:break-all;">${safeOrderId}</p>
                                        </td>
                                        <td style="padding:16px 20px;width:50%;vertical-align:top;border-bottom:1px solid #E3EFE6;">
                                            <p style="margin:0 0 4px 0;font-size:10px;text-transform:uppercase;letter-spacing:1.2px;color:#6B7280;font-weight:700;">Payment Date</p>
                                            <p style="margin:0;font-size:13px;font-weight:600;color:#111827;">${formattedDate}</p>
                                        </td>
                                    </tr>
                                    <tr>
                                        <td style="padding:16px 20px;width:50%;vertical-align:top;">
                                            <p style="margin:0 0 4px 0;font-size:10px;text-transform:uppercase;letter-spacing:1.2px;color:#6B7280;font-weight:700;">Billed To</p>
                                            <p style="margin:0;font-size:13px;font-weight:600;color:#111827;">${safeCustomerEmail}</p>
                                        </td>
                                        <td style="padding:16px 20px;width:50%;vertical-align:top;">
                                            <p style="margin:0 0 4px 0;font-size:10px;text-transform:uppercase;letter-spacing:1.2px;color:#6B7280;font-weight:700;">Payment Method</p>
                                            <p style="margin:0;font-size:13px;font-weight:600;color:#111827;">${methodLabel}</p>
                                        </td>
                                    </tr>
                                </table>
                            </td>
                        </tr>

                        <!-- Line Items Table -->
                        <tr>
                            <td style="padding:0 36px 24px 36px;">
                                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">
                                    <thead>
                                        <tr>
                                            <th align="left" style="padding:10px 0;border-bottom:2px solid #003B1B;font-size:11px;text-transform:uppercase;letter-spacing:1px;color:#6B7280;">Description</th>
                                            <th align="right" style="padding:10px 0;border-bottom:2px solid #003B1B;font-size:11px;text-transform:uppercase;letter-spacing:1px;color:#6B7280;">Amount</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        <tr>
                                            <td style="padding:16px 0;border-bottom:1px solid #E5EFE8;">
                                                <p style="margin:0 0 4px 0;font-size:15px;font-weight:700;color:#003B1B;">${safePackageName}</p>
                                                <p style="margin:0;font-size:12px;color:#6B7280;">Active through ${formattedExpiry}${safeTransactionId ? ` &bull; Ref: ${safeTransactionId}` : ""}</p>
                                            </td>
                                            <td align="right" style="padding:16px 0;border-bottom:1px solid #E5EFE8;font-size:15px;font-weight:700;color:#111827;white-space:nowrap;">
                                                ${formattedAmount}
                                            </td>
                                        </tr>
                                        <tr>
                                            <td style="padding:16px 0 4px 0;font-size:14px;font-weight:700;color:#003B1B;">Total Paid</td>
                                            <td align="right" style="padding:16px 0 4px 0;font-size:20px;font-weight:800;color:#003B1B;white-space:nowrap;">${formattedAmount}</td>
                                        </tr>
                                    </tbody>
                                </table>
                            </td>
                        </tr>

                        <!-- CTA Button -->
                        <tr>
                            <td align="center" style="padding:6px 36px 34px 36px;">
                                <a href="https://yourbrandformulator.com/dashboard/formula-builder" style="display:inline-block;background-color:#003B1B;color:#FFFFFF;text-decoration:none;font-size:14px;font-weight:700;padding:14px 32px;border-radius:10px;letter-spacing:0.3px;">
                                    Open Formula Builder &rarr;
                                </a>
                            </td>
                        </tr>

                        <!-- Footer -->
                        <tr>
                            <td style="background-color:#F8FCF9;padding:20px 36px;text-align:center;font-size:12px;color:#6B7280;border-top:1px solid #E5EFE8;line-height:1.6;">
                                Need help with your billing or subscription?
                                <a href="https://yourbrandformulator.com/dashboard/contact" style="color:#004A25;font-weight:600;text-decoration:none;">Contact Lab Support</a><br/>
                                &copy; ${new Date().getFullYear()} Your Brand Cosmetics &bull; yourbrandformulator.com
                            </td>
                        </tr>

                    </table>
                </td>
            </tr>
        </table>
    </body>
    </html>
    `;
};

export const newBlogEmailTemplate = (params: NewBlogEmailParams): string => {
    const safeTitle = escapeHtml(params.title || "New Article");
    const safeExcerpt = escapeHtml(params.excerpt || "");
    const safeCategory = escapeHtml(params.category || "Formulation");
    const safeAuthor = escapeHtml(params.authorName || "Your Brand Editorial Team");
    const readTime = Number(params.readTimeMinutes) > 0 ? `${params.readTimeMinutes} min read` : "";
    const safeUrl = escapeHtml(params.articleUrl);
    const safeUnsubscribeUrl = params.unsubscribeUrl
        ? escapeHtml(params.unsubscribeUrl)
        : "";
    const hasHttpsCover =
        typeof params.coverImageUrl === "string" &&
        /^https:\/\//i.test(params.coverImageUrl.trim());
    const safeCover = hasHttpsCover ? escapeHtml(params.coverImageUrl!.trim()) : "";

    return `
    <!DOCTYPE html>
    <html lang="en">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>${safeTitle} — Your Brand Cosmetics</title>
    </head>
    <body style="margin:0;padding:0;background-color:#F4FBF6;font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1F2937;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#F4FBF6;padding:36px 14px;">
            <tr>
                <td align="center">
                    <table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background:#FFFFFF;border-radius:18px;overflow:hidden;border:1px solid #DCEEE1;box-shadow:0 12px 32px rgba(0,59,27,0.07);">
                        <tr>
                            <td style="background:linear-gradient(135deg,#004A25 0%,#002B14 100%);padding:30px 34px;text-align:left;">
                                <p style="margin:0 0 8px 0;font-size:11px;letter-spacing:2.5px;text-transform:uppercase;color:#B1F2BE;font-weight:700;">YOUR BRAND COSMETICS &bull; NEW ARTICLE</p>
                                <h1 style="margin:0;font-family:Georgia,'Times New Roman',serif;font-size:24px;line-height:1.35;font-weight:700;color:#FFFFFF;">${safeTitle}</h1>
                            </td>
                        </tr>
                        ${
                            safeCover
                                ? `<tr>
                                    <td style="padding:0;">
                                        <img src="${safeCover}" alt="${safeTitle}" style="display:block;width:100%;max-height:280px;object-fit:cover;border:0;" />
                                    </td>
                                   </tr>`
                                : ""
                        }
                        <tr>
                            <td style="padding:30px 34px;">
                                <div style="margin-bottom:16px;">
                                    <span style="display:inline-block;background-color:#EDF8F1;color:#004A25;font-size:12px;font-weight:700;padding:5px 12px;border-radius:999px;">${safeCategory}</span>
                                    ${
                                        readTime
                                            ? `<span style="margin-left:10px;font-size:12px;color:#6B7280;">${escapeHtml(readTime)}</span>`
                                            : ""
                                    }
                                </div>
                                ${
                                    safeExcerpt
                                        ? `<p style="margin:0 0 22px 0;font-size:15px;line-height:1.7;color:#374151;">${safeExcerpt}</p>`
                                        : ""
                                }
                                <p style="margin:0 0 26px 0;font-size:13px;color:#6B7280;">By <strong style="color:#003B1B;">${safeAuthor}</strong></p>
                                <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;background-color:#004A25;color:#FFFFFF;text-decoration:none;font-size:14px;font-weight:700;padding:13px 28px;border-radius:10px;">Read Full Article &rarr;</a>
                            </td>
                        </tr>
                        <tr>
                            <td style="background-color:#F8FCF9;padding:18px 28px;text-align:center;font-size:12px;color:#6B7280;border-top:1px solid #E5EFE8;line-height:1.7;">
                                You received this email because you have an account or newsletter subscription with Your Brand Cosmetics.<br/>
                                ${
                                    safeUnsubscribeUrl
                                        ? `<a href="${safeUnsubscribeUrl}" style="color:#004A25;font-weight:600;text-decoration:underline;">Unsubscribe from article emails</a><br/>`
                                        : ""
                                }
                                &copy; ${new Date().getFullYear()} Your Brand Cosmetics. All rights reserved.
                            </td>
                        </tr>
                    </table>
                </td>
            </tr>
        </table>
    </body>
    </html>
    `;
};
