import express, { type Request, type Response } from 'express';
import { body, validationResult } from 'express-validator';
import { rateLimit } from '../middleware/rateLimit.js';
import { sendMail } from '../lib/mailer.js';

const router = express.Router();

/**
 * POST /api/contact — delivers the contact form to CONTACT_TO_EMAIL.
 * Body: { name, email, subject, message, website? }  (`website` is a honeypot; bots fill it)
 */
router.post(
  '/',
  rateLimit({ limit: 5, windowMs: 60 * 60 * 1000, message: 'Too many messages. Please try again later.' }),
  [
    body('name').isString().trim().isLength({ min: 1, max: 120 }),
    body('email').isEmail().normalizeEmail(),
    body('subject').isString().trim().isLength({ min: 1, max: 200 }),
    body('message').isString().trim().isLength({ min: 1, max: 5000 }),
  ],
  async (req: Request, res: Response) => {
    if (!validationResult(req).isEmpty()) {
      return res.status(400).json({ error: 'Please fill in every field with a valid email.' });
    }

    if (typeof req.body.website === 'string' && req.body.website.trim()) {
      return res.json({ message: 'Message sent' });
    }

    const to = process.env.CONTACT_TO_EMAIL;
    if (!to) {
      console.error('Contact form: CONTACT_TO_EMAIL is not set');
      return res.status(503).json({ error: 'The contact form is not available right now.' });
    }

    const { name, email, subject, message } = req.body as Record<string, string>;
    try {
      await sendMail({
        to,
        replyTo: email,
        subject: `[LinkNest contact] ${subject}`,
        text: `From: ${name} <${email}>\n\n${message}`,
      });
      res.json({ message: 'Message sent' });
    } catch (error) {
      console.error('Contact form error:', error);
      res.status(502).json({ error: 'Could not send your message. Please try again later.' });
    }
  }
);

export default router;
