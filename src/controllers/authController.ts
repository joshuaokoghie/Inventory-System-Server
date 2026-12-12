// src/controllers/authController.ts
//
// Sign-in, sign-out and changing one's own password happen in the browser with
// Supabase Auth directly. The server only reports who is signed in, and lets
// the main admin list the admin accounts and reset a branch admin's password
// (which replaces the old recovery codes and security questions).
import { Request, Response } from 'express';
import { randomBytes } from 'crypto';
import { dbService } from '../models/database';
import { supabaseAdmin } from '../config/supabase';

interface AccountRow {
  id: string;
  role: 'main_admin' | 'branch_admin';
  username: string | null;
  pharmacy_id: string | null;
  pharmacy_name: string | null;
  created_at: string;
}

export class AuthController {
  // GET /api/auth/me
  public static async me(req: Request, res: Response): Promise<void> {
    const auth = req.auth!;
    res.json({
      success: true,
      data: {
        id: auth.userId,
        email: auth.email,
        username: auth.username,
        role: auth.role,
        homePharmacyId: auth.pharmacyId,
        pharmacy: req.pharmacy ?? null,
        mustChangePassword: auth.mustChangePassword,
        canResetPasswords: !!supabaseAdmin
      }
    });
  }

  // GET /api/auth/accounts (main admin only)
  public static async listAccounts(_req: Request, res: Response): Promise<void> {
    try {
      const rows = await dbService.all<AccountRow>(`
        SELECT p.id, p.role, p.username, p.pharmacy_id, ph.name AS pharmacy_name, p.created_at
        FROM profiles p
        LEFT JOIN pharmacies ph ON ph.id = p.pharmacy_id
        ORDER BY p.role DESC, ph.name NULLS FIRST
      `);

      // Emails and sign-in times live in Supabase Auth, readable only with the
      // secret key.
      const authUsers = new Map<string, { email: string | null; lastSignInAt: string | null }>();
      if (supabaseAdmin) {
        const { data, error } = await supabaseAdmin.auth.admin.listUsers({ perPage: 1000 });
        if (!error) {
          data.users.forEach((u) =>
            authUsers.set(u.id, { email: u.email ?? null, lastSignInAt: u.last_sign_in_at ?? null })
          );
        }
      }

      res.json({
        success: true,
        data: rows.map((r) => ({
          id: r.id,
          role: r.role,
          username: r.username,
          pharmacyId: r.pharmacy_id,
          pharmacyName: r.pharmacy_name,
          createdAt: r.created_at,
          email: authUsers.get(r.id)?.email ?? null,
          lastSignInAt: authUsers.get(r.id)?.lastSignInAt ?? null
        }))
      });
    } catch (error) {
      console.error('List accounts error:', error);
      res.status(500).json({ success: false, error: 'Failed to list accounts' });
    }
  }

  // POST /api/auth/accounts/:id/reset-password (main admin only)
  // Gives a branch admin a new temporary password, shown once, which they must
  // change after signing in.
  public static async resetAccountPassword(req: Request, res: Response): Promise<void> {
    try {
      if (!supabaseAdmin) {
        res.status(501).json({
          success: false,
          error: 'Password reset is not configured on the server (SUPABASE_SECRET_KEY is missing).'
        });
        return;
      }

      const { id } = req.params;
      const target = await dbService.get<AccountRow>(
        'SELECT id, role, username FROM profiles WHERE id = $1',
        [id]
      );
      if (!target) {
        res.status(404).json({ success: false, error: 'Account not found' });
        return;
      }
      if (target.role !== 'branch_admin') {
        res.status(400).json({
          success: false,
          error: 'Only branch admin passwords can be reset here. Change your own password on the Account page.'
        });
        return;
      }

      const temporaryPassword = randomBytes(9).toString('base64url');
      const { error } = await supabaseAdmin.auth.admin.updateUserById(id, {
        password: temporaryPassword,
        user_metadata: { username: target.username, must_change_password: true }
      });
      if (error) throw error;

      res.json({
        success: true,
        data: { temporaryPassword },
        message: 'Give this temporary password to the branch admin. They must change it after signing in.'
      });
    } catch (error) {
      console.error('Reset password error:', error);
      res.status(500).json({ success: false, error: 'Failed to reset password' });
    }
  }
}
