import express, { type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import { body, validationResult } from 'express-validator';
import prisma from '../lib/prisma.js';
import { authenticate, type AuthRequest } from '../middleware/auth.middleware.js';
import { RateLimiter, clientIp, rateLimit } from '../middleware/rateLimit.js';
import { consumeAuthToken, issueAuthToken, signSessionToken } from '../lib/authTokens.js';
import { actionEmail, appUrl, isMailerConfigured, sendMail } from '../lib/mailer.js';

const router = express.Router();

const PASSWORD_MIN = 8;

/**
 * Email verification is enforced whenever a mail provider is configured
 * (otherwise new users could never confirm). Override with REQUIRE_EMAIL_VERIFICATION=false.
 */
function verificationRequired(): boolean {
  if (process.env.REQUIRE_EMAIL_VERIFICATION === 'false') return false;
  return isMailerConfigured();
}

/** Compared against when the email is unknown so response timing does not reveal accounts. */
const DUMMY_HASH = bcrypt.hashSync('linknest-timing-guard', 10);

const userSelect = { id: true, email: true, fullName: true, createdAt: true } as const;

// --- Throttling -------------------------------------------------------------
// Per IP: 20 login attempts / 15 min. Per account: locked for 15 min after 5 failures.
const loginIpLimiter = new RateLimiter(20, 15 * 60 * 1000);
const loginAccountFailures = new RateLimiter(5, 15 * 60 * 1000);
const emailLimiter = rateLimit({
  limit: 5,
  windowMs: 15 * 60 * 1000,
  message: 'Too many requests. Please wait a few minutes and try again.',
});

async function sendVerificationEmail(user: { id: string; email: string }) {
  const token = await issueAuthToken(user.id, 'email_verify');
  const link = `${appUrl()}/verify-email?token=${encodeURIComponent(token)}`;
  const { text, html } = actionEmail({
    heading: 'Confirm your email',
    body: 'Thanks for signing up for LinkNest. Confirm your email address to start saving links.',
    actionLabel: 'Confirm email',
    actionUrl: link,
    footer: 'This link expires in 24 hours. If you did not sign up, you can ignore this email.',
  });
  await sendMail({ to: user.email, subject: 'Confirm your LinkNest email', text, html });
}

async function sendPasswordResetEmail(user: { id: string; email: string }) {
  const token = await issueAuthToken(user.id, 'password_reset');
  const link = `${appUrl()}/reset-password?token=${encodeURIComponent(token)}`;
  const { text, html } = actionEmail({
    heading: 'Reset your password',
    body: 'Someone (hopefully you) asked to reset the password for your LinkNest account.',
    actionLabel: 'Choose a new password',
    actionUrl: link,
    footer: 'This link expires in one hour. If you did not ask for this, you can ignore this email.',
  });
  await sendMail({ to: user.email, subject: 'Reset your LinkNest password', text, html });
}

const SIGNUP_CHECK_EMAIL = 'Check your email for a link to confirm your account.';

// Register
router.post(
  '/register',
  emailLimiter,
  [
    body('email').isEmail().normalizeEmail(),
    body('password').isLength({ min: PASSWORD_MIN }),
    body('fullName').optional().trim().isLength({ max: 255 }),
  ],
  async (req: Request, res: Response) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { email, password, fullName } = req.body;
      const requireVerification = verificationRequired();

      const existingUser = await prisma.user.findUnique({ where: { email } });

      if (existingUser) {
        if (requireVerification) {
          // Same answer as a fresh signup so the endpoint does not reveal who has an account.
          if (!existingUser.emailVerifiedAt) {
            await sendVerificationEmail(existingUser).catch((e) => console.error('Resend verify error:', e));
          }
          return res.status(202).json({ verificationRequired: true, message: SIGNUP_CHECK_EMAIL });
        }
        return res.status(400).json({ error: 'Could not create an account with these details.' });
      }

      const hashedPassword = await bcrypt.hash(password, 10);

      const user = await prisma.user.create({
        data: {
          email,
          password: hashedPassword,
          fullName,
          emailVerifiedAt: requireVerification ? null : new Date(),
          profile: {
            create: {
              fullName,
            },
          },
        },
        select: { ...userSelect, tokenVersion: true },
      });

      if (requireVerification) {
        await sendVerificationEmail(user).catch((e) => console.error('Send verify error:', e));
        return res.status(202).json({ verificationRequired: true, message: SIGNUP_CHECK_EMAIL });
      }

      const { tokenVersion, ...publicUser } = user;
      res.status(201).json({
        user: publicUser,
        token: signSessionToken({ id: user.id, email: user.email, tokenVersion }),
      });
    } catch (error) {
      console.error('Register error:', error);
      res.status(500).json({ error: 'Failed to register user' });
    }
  }
);

// Login
router.post(
  '/login',
  [
    body('email').isEmail().normalizeEmail(),
    body('password').notEmpty(),
  ],
  async (req: Request, res: Response) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { email, password } = req.body as { email: string; password: string };
      const ipKey = clientIp(req);
      const accountKey = email.toLowerCase();

      const ipWait = loginIpLimiter.hit(ipKey);
      const accountWait = loginAccountFailures.blockedFor(accountKey);
      const wait = Math.max(ipWait, accountWait);
      if (wait > 0) {
        res.setHeader('Retry-After', String(wait));
        return res.status(429).json({
          error: 'Too many sign-in attempts. Please wait a few minutes or reset your password.',
        });
      }

      const user = await prisma.user.findUnique({ where: { email } });

      // Compare against a dummy hash when the user is missing so timing does not reveal accounts.
      const hash = user?.password ?? DUMMY_HASH;
      const isValidPassword = await bcrypt.compare(password, hash);

      if (!user || !isValidPassword) {
        loginAccountFailures.hit(accountKey);
        return res.status(401).json({ error: 'Invalid credentials' });
      }

      loginAccountFailures.reset(accountKey);

      if (!user.emailVerifiedAt && verificationRequired()) {
        return res.status(403).json({
          error: 'Please confirm your email first. We can send you a new link.',
          code: 'EMAIL_NOT_VERIFIED',
        });
      }

      res.json({
        user: {
          id: user.id,
          email: user.email,
          fullName: user.fullName,
        },
        token: signSessionToken(user),
      });
    } catch (error) {
      console.error('Login error:', error);
      res.status(500).json({ error: 'Failed to login' });
    }
  }
);

// Confirm email address
router.post('/verify-email', [body('token').isString()], async (req: Request, res: Response) => {
  try {
    const userId = await consumeAuthToken(req.body.token, 'email_verify');
    if (!userId) {
      return res.status(400).json({ error: 'This link is invalid or has expired.' });
    }
    const user = await prisma.user.update({
      where: { id: userId },
      data: { emailVerifiedAt: new Date() },
      select: { ...userSelect, tokenVersion: true },
    });
    const { tokenVersion, ...publicUser } = user;
    res.json({ user: publicUser, token: signSessionToken({ id: user.id, email: user.email, tokenVersion }) });
  } catch (error) {
    console.error('Verify email error:', error);
    res.status(500).json({ error: 'Failed to verify email' });
  }
});

// Send a new verification link (same answer whether or not the account exists)
router.post(
  '/resend-verification',
  emailLimiter,
  [body('email').isEmail().normalizeEmail()],
  async (req: Request, res: Response) => {
    const generic = { message: 'If that account needs confirming, we sent a new link.' };
    try {
      if (!validationResult(req).isEmpty()) return res.json(generic);
      const user = await prisma.user.findUnique({ where: { email: req.body.email } });
      if (user && !user.emailVerifiedAt) {
        await sendVerificationEmail(user);
      }
      res.json(generic);
    } catch (error) {
      console.error('Resend verification error:', error);
      res.json(generic);
    }
  }
);

// Request a password reset link (same answer whether or not the account exists)
router.post(
  '/forgot-password',
  emailLimiter,
  [body('email').isEmail().normalizeEmail()],
  async (req: Request, res: Response) => {
    const generic = { message: 'If an account exists for that email, we sent a reset link.' };
    try {
      if (!validationResult(req).isEmpty()) return res.json(generic);
      const user = await prisma.user.findUnique({ where: { email: req.body.email } });
      if (user) {
        await sendPasswordResetEmail(user);
      }
      res.json(generic);
    } catch (error) {
      console.error('Forgot password error:', error);
      res.json(generic);
    }
  }
);

// Set a new password with a reset token. Signs out every existing session.
router.post(
  '/reset-password',
  emailLimiter,
  [body('token').isString(), body('password').isLength({ min: PASSWORD_MIN })],
  async (req: Request, res: Response) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }
      const userId = await consumeAuthToken(req.body.token, 'password_reset');
      if (!userId) {
        return res.status(400).json({ error: 'This link is invalid or has expired.' });
      }
      const password = await bcrypt.hash(req.body.password, 10);
      // Receiving the reset email proves the address, so an unconfirmed account becomes confirmed.
      await prisma.user.updateMany({
        where: { id: userId, emailVerifiedAt: null },
        data: { emailVerifiedAt: new Date() },
      });
      const user = await prisma.user.update({
        where: { id: userId },
        data: { password, tokenVersion: { increment: 1 } },
        select: { ...userSelect, tokenVersion: true },
      });
      loginAccountFailures.reset(user.email.toLowerCase());
      const { tokenVersion, ...publicUser } = user;
      res.json({ user: publicUser, token: signSessionToken({ id: user.id, email: user.email, tokenVersion }) });
    } catch (error) {
      console.error('Reset password error:', error);
      res.status(500).json({ error: 'Failed to reset password' });
    }
  }
);

// Revoke every session for this account (including the current one)
router.post('/logout-all', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    await prisma.user.update({
      where: { id: req.userId! },
      data: { tokenVersion: { increment: 1 } },
    });
    res.json({ message: 'Signed out everywhere' });
  } catch (error) {
    console.error('Logout all error:', error);
    res.status(500).json({ error: 'Failed to sign out' });
  }
});

// Get current user
router.get('/me', authenticate, async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId!;

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        fullName: true,
        avatarUrl: true,
        createdAt: true,
        profile: true,
      },
    });

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    res.json({ user });
  } catch (error) {
    console.error('Get user error:', error);
    res.status(500).json({ error: 'Failed to get user' });
  }
});

export default router;
