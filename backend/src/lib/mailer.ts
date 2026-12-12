/**
 * Transactional email via Resend's HTTP API (no SDK needed).
 *
 * Env:
 *   RESEND_API_KEY  – enables sending. Without it, emails are printed to the server log
 *                     (fine for local development, not for production).
 *   MAIL_FROM       – e.g. "LinkNest <no-reply@your-domain>" (domain must be verified in Resend)
 *   APP_URL         – public site URL used in links; falls back to FRONTEND_URL.
 */

export type MailMessage = {
  to: string;
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
};

export function isMailerConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY && process.env.MAIL_FROM);
}

export function appUrl(): string {
  const raw = process.env.APP_URL || process.env.FRONTEND_URL || 'http://localhost:5173';
  return raw.replace(/\/+$/, '');
}

export async function sendMail(message: MailMessage): Promise<void> {
  if (!isMailerConfigured()) {
    console.warn(
      `[mailer] RESEND_API_KEY/MAIL_FROM not set — email not sent.\n  To: ${message.to}\n  Subject: ${message.subject}\n${message.text}`
    );
    return;
  }

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: process.env.MAIL_FROM,
      to: [message.to],
      subject: message.subject,
      text: message.text,
      ...(message.html && { html: message.html }),
      ...(message.replyTo && { reply_to: message.replyTo }),
    }),
    signal: AbortSignal.timeout(10000),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`Email send failed (${response.status}): ${detail.slice(0, 200)}`);
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Simple branded email with one call-to-action button. */
export function actionEmail(opts: { heading: string; body: string; actionLabel: string; actionUrl: string; footer?: string }) {
  const text = `${opts.heading}\n\n${opts.body}\n\n${opts.actionLabel}: ${opts.actionUrl}\n\n${opts.footer ?? ''}`.trim();
  const html = `<!doctype html><html><body style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f9fafb;padding:24px;color:#111827">
<div style="max-width:480px;margin:0 auto;background:#fff;border-radius:12px;padding:28px;border:1px solid #e5e7eb">
<h1 style="font-size:20px;margin:0 0 12px">${escapeHtml(opts.heading)}</h1>
<p style="font-size:15px;line-height:1.5;margin:0 0 20px">${escapeHtml(opts.body)}</p>
<p style="margin:0 0 20px"><a href="${escapeHtml(opts.actionUrl)}" style="display:inline-block;background:#4f46e5;color:#fff;text-decoration:none;padding:10px 18px;border-radius:999px;font-weight:600">${escapeHtml(opts.actionLabel)}</a></p>
<p style="font-size:12px;color:#6b7280;margin:0;word-break:break-all">${escapeHtml(opts.actionUrl)}</p>
${opts.footer ? `<p style="font-size:12px;color:#6b7280;margin:16px 0 0">${escapeHtml(opts.footer)}</p>` : ''}
</div></body></html>`;
  return { text, html };
}
