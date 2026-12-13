import nodemailer from 'nodemailer';
import type { ServerConfig } from '../config';

export function isSmtpConfigured(config: ServerConfig): boolean {
  return Boolean(config.smtpHost && config.smtpUser && config.smtpPass);
}

function createTransporter(config: ServerConfig) {
  if (!isSmtpConfigured(config)) return null;
  return nodemailer.createTransport({
    host: config.smtpHost,
    port: config.smtpPort,
    secure: config.smtpPort === 465,
    auth: {
      user: config.smtpUser,
      pass: config.smtpPass,
    },
  });
}

export async function sendPasswordResetEmail(
  config: ServerConfig,
  toEmail: string,
  code: string
): Promise<boolean> {
  const transporter = createTransporter(config);
  if (!transporter) return false;

  try {
    await transporter.sendMail({
      from: config.smtpFrom,
      to: toEmail,
      subject: `${code} is your Overture password reset code`,
      text: [
        `Your Overture password reset code is: ${code}`,
        ``,
        `This code expires in 15 minutes. If you did not request a password reset, you can safely ignore this message.`,
      ].join('\n'),
      html: `
        <div style="font-family:-apple-system,BlinkMacSystemFont,'Inter',sans-serif;max-width:480px;margin:0 auto;padding:28px;background:#0B0C0E;color:#F4F3EF;border-radius:16px;">
          <div style="font-size:11px;letter-spacing:0.14em;text-transform:uppercase;color:#C9A96E;margin-bottom:8px;">Overture</div>
          <h2 style="font-family:Georgia,serif;font-weight:400;font-size:28px;margin:0 0 12px;">Password Reset</h2>
          <p style="font-size:14px;line-height:1.6;color:#9B9CA4;margin:0 0 18px;">
            Enter this 6-digit code in Overture to set a new password:
          </p>
          <div style="padding:16px;border-radius:12px;background:#14161A;border:1px solid rgba(255,255,255,0.12);text-align:center;font-family:ui-monospace,Menlo,monospace;font-size:32px;letter-spacing:8px;color:#C9A96E;">
            ${code}
          </div>
          <p style="font-size:12px;color:#9B9CA4;margin:18px 0 0;">
            This code expires in 15 minutes. If you didn't ask for this, you can safely ignore this email.
          </p>
        </div>
      `,
    });
    return true;
  } catch (err) {
    console.error(
      `[overture-server] Password reset email failed for ${toEmail}:`,
      err instanceof Error ? err.message : err
    );
    return false;
  }
}

export async function sendWelcomeEmail(
  config: ServerConfig,
  toEmail: string,
  displayName: string
): Promise<boolean> {
  const transporter = createTransporter(config);
  if (!transporter) return false;

  try {
    await transporter.sendMail({
      from: config.smtpFrom,
      to: toEmail,
      subject: 'Welcome to Overture — Chess Opening Studio',
      text: [
        `Hi ${displayName},`,
        ``,
        `Welcome to Overture! Your account (${toEmail}) is ready.`,
        `Explore openings with Hyperion and Lichess Masters, build your White and Black repertoires, and sharpen your memory with quick daily drills.`,
        ``,
        `Open Overture: ${config.publicUrl}/`,
      ].join('\n'),
      html: `
        <div style="font-family:-apple-system,BlinkMacSystemFont,'Inter',sans-serif;max-width:520px;margin:0 auto;padding:28px;background:#0B0C0E;color:#F4F3EF;border-radius:16px;">
          <div style="font-size:11px;letter-spacing:0.14em;text-transform:uppercase;color:#C9A96E;margin-bottom:8px;">Quiet Mastery</div>
          <h2 style="font-family:Georgia,serif;font-weight:400;font-size:30px;margin:0 0 12px;">Welcome to Overture</h2>
          <p style="font-size:14px;line-height:1.6;color:#9B9CA4;margin:0 0 20px;">
            Hi <strong style="color:#F4F3EF;">${displayName}</strong> — your account is ready. Explore openings with Lichess Masters and <strong style="color:#F4F3EF;">Hyperion</strong>, build your White and Black repertoires, and practice lines with daily drills.
          </p>
          <a href="${config.publicUrl}/" style="display:inline-block;padding:11px 20px;border-radius:10px;background:#C9A96E;color:#141518;text-decoration:none;font-size:14px;font-weight:600;">
            Open Overture
          </a>
        </div>
      `,
    });
    return true;
  } catch (err) {
    console.error(
      `[overture-server] Welcome email failed for ${toEmail}:`,
      err instanceof Error ? err.message : err
    );
    return false;
  }
}
