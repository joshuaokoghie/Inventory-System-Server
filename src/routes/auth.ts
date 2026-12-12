// src/routes/auth.ts
// Mounted under /api/auth, behind requireUser. Sign-in itself happens in the
// browser with Supabase Auth.
import { Router } from 'express';
import { AuthController } from '../controllers/authController';
import { requireMainAdmin } from '../middleware/authMiddleware';

const router = Router();

// GET /api/auth/me - the signed-in admin, their role and branch
router.get('/me', AuthController.me);

// GET /api/auth/accounts - all admin accounts (main admin only)
router.get('/accounts', requireMainAdmin, AuthController.listAccounts);

// POST /api/auth/accounts/:id/reset-password - new temporary password for a branch admin
router.post('/accounts/:id/reset-password', requireMainAdmin, AuthController.resetAccountPassword);

export default router;
