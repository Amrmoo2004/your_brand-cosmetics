import nodemailer, { SendMailOptions, SentMessageInfo, Transporter } from "nodemailer";
import dotenv from "dotenv";

dotenv.config();

interface SendEmailParams {
    from?: string;
    to?: string | string[];
    cc?: string | string[];
    bcc?: string | string[];
    text?: string;
    html?: string;
    subject?: string;
    attachments?: SendMailOptions['attachments'];
    headers?: SendMailOptions['headers'];
}

let cachedTransporter: { key: string; instance: Transporter } | null = null;

export function getMailTransporter(): Transporter {
    const host = process.env.BREVO_SMTP_HOST || "";
    const port = Number(process.env.BREVO_SMTP_PORT) || 587;
    const user = process.env.BREVO_SMTP_USER || "";
    const pass = process.env.BREVO_SMTP_PASS || "";
    const configKey = `${host}|${port}|${user}`;

    if (cachedTransporter && cachedTransporter.key === configKey) {
        return cachedTransporter.instance;
    }

    if (cachedTransporter) {
        try {
            cachedTransporter.instance.close();
        } catch {
            // ignore close errors during reconfiguration
        }
    }

    const instance = nodemailer.createTransport({
        host,
        port,
        secure: false,
        pool: true,
        maxConnections: 5,
        maxMessages: 100,
        auth: { user, pass },
    });

    cachedTransporter = { key: configKey, instance };
    return instance;
}

export async function sendemails({
    from = process.env.BREVO_FROM_EMAIL as string,
    to = "",
    cc = "",
    bcc = "",
    text = "",
    html = "",
    subject = "yourbrand cosmetics",
    attachments = [],
    headers = undefined,
}: SendEmailParams = {}): Promise<SentMessageInfo> {
    const transporter = getMailTransporter();

    try {
        const info = await transporter.sendMail({
            from: `"YOUR BRAND COSMETICS" <${from}>`,
            to,
            cc,
            bcc,
            text,
            html,
            subject,
            attachments,
            headers,
        });

        return info;
    } catch (error) {
        console.error("Error sending email:", error);
        throw error;
    }
}