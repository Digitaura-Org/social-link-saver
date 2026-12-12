import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { StringValue } from 'ms';
import prisma from './prisma.js';

export type AuthTokenType = 'email_verify' | 'password_reset';

const TTL_MS: Record<AuthTokenType, number> = {
  email_verify: 24 * 60 * 60 * 1000,
  password_reset: 60 * 60 * 1000,
};

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/** Creates a one-time token (replacing any unused one of the same type) and returns the raw value. */
export async function issueAuthToken(userId: string, type: AuthTokenType): Promise<string> {
  const token = crypto.randomBytes(32).toString('base64url');
  await prisma.authToken.deleteMany({ where: { userId, type, usedAt: null } });
  await prisma.authToken.create({
    data: {
      userId,
      type,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + TTL_MS[type]),
    },
  });
  return token;
}

/** Marks the token used and returns its user id, or null if it is unknown, used or expired. */
export async function consumeAuthToken(token: string, type: AuthTokenType): Promise<string | null> {
  if (typeof token !== 'string' || token.length < 20 || token.length > 200) return null;
  const record = await prisma.authToken.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!record || record.type !== type || record.usedAt || record.expiresAt <= new Date()) {
    return null;
  }
  // Conditional update so two concurrent requests cannot both use the token.
  const { count } = await prisma.authToken.updateMany({
    where: { id: record.id, usedAt: null },
    data: { usedAt: new Date() },
  });
  return count === 1 ? record.userId : null;
}

export function signSessionToken(user: { id: string; email: string; tokenVersion: number }): string {
  const JWT_SECRET = process.env.JWT_SECRET;
  if (!JWT_SECRET) {
    throw new Error('JWT_SECRET is not defined');
  }
  const expiresIn = (process.env.JWT_EXPIRES_IN ?? '7d') as StringValue;
  return jwt.sign({ userId: user.id, email: user.email, tv: user.tokenVersion }, JWT_SECRET, { expiresIn });
}
