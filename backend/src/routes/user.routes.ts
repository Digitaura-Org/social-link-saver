import express, { type Response } from 'express';
import bcrypt from 'bcryptjs';
import { body, validationResult } from 'express-validator';
import prisma from '../lib/prisma.js';
import { authenticate, AuthRequest } from '../middleware/auth.middleware.js';

const router = express.Router();

// All routes require authentication
router.use(authenticate);

// Get user profile
router.get('/profile', async (req: AuthRequest, res: Response) => {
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
        _count: {
          select: {
            links: true,
            categories: true,
          },
        },
      },
    });

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    res.json({ user });
  } catch (error) {
    console.error('Get profile error:', error);
    res.status(500).json({ error: 'Failed to fetch profile' });
  }
});

// Update user profile
router.put(
  '/profile',
  [
    body('fullName').optional().trim(),
    body('avatarUrl').optional().isURL(),
  ],
  async (req: AuthRequest, res: Response) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const userId = req.userId!;
      const { fullName, avatarUrl } = req.body;

      // Update user
      const user = await prisma.user.update({
        where: { id: userId },
        data: {
          ...(fullName !== undefined && { fullName }),
          ...(avatarUrl !== undefined && { avatarUrl }),
        },
        select: {
          id: true,
          email: true,
          fullName: true,
          avatarUrl: true,
          createdAt: true,
        },
      });

      // Update or create profile
      await prisma.userProfile.upsert({
        where: { userId },
        update: {
          fullName: fullName || undefined,
          avatarUrl: avatarUrl || undefined,
        },
        create: {
          userId,
          fullName: fullName || undefined,
          avatarUrl: avatarUrl || undefined,
        },
      });

      res.json({ user });
    } catch (error) {
      console.error('Update profile error:', error);
      res.status(500).json({ error: 'Failed to update profile' });
    }
  }
);

// Permanently delete the signed-in account and everything in it (links, categories, tags cascade).
router.delete(
  '/me',
  [body('password').isString().notEmpty()],
  async (req: AuthRequest, res: Response) => {
    try {
      if (!validationResult(req).isEmpty()) {
        return res.status(400).json({ error: 'Enter your password to delete the account.' });
      }
      const user = await prisma.user.findUnique({ where: { id: req.userId! } });
      if (!user) {
        return res.status(404).json({ error: 'User not found' });
      }
      const ok = await bcrypt.compare(req.body.password, user.password);
      if (!ok) {
        return res.status(401).json({ error: 'Incorrect password' });
      }
      await prisma.user.delete({ where: { id: user.id } });
      res.json({ message: 'Account deleted' });
    } catch (error) {
      console.error('Delete account error:', error);
      res.status(500).json({ error: 'Failed to delete account' });
    }
  }
);

export default router;
