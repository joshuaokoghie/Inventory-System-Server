// src/middleware/authMiddleware.ts
//
// Every /api route except /api/health requires a Supabase Auth session. The
// browser signs in with Supabase directly and sends its access token as
// `Authorization: Bearer <token>`. Here the token is verified with Supabase,
// the user's profile (role and branch) is loaded, and the rest of the request
// runs as that user (see db/requestContext.ts and models/database.ts).
import { Request, Response, NextFunction } from 'express';
import { supabaseAuth } from '../config/supabase';
import { runAsUser, UserClaims } from '../db/requestContext';
import { dbService } from '../models/database';

export type AdminRole = 'main_admin' | 'branch_admin';

export interface AuthInfo {
  userId: string;
  email: string | null;
  role: AdminRole;
  pharmacyId: string | null; // the branch of a branch admin; null for the main admin
  username: string | null;
  mustChangePassword: boolean;
  claims: UserClaims;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthInfo;
    }
  }
}

// Verifying a token is a round trip to Supabase Auth, so a verified token and
// its profile are reused for up to a minute (never past the token's expiry).
const CACHE_MS = 60_000;
const MAX_CACHED = 1000;
const cache = new Map<string, { auth: AuthInfo; until: number }>();

const unauthorized = (res: Response, error: string) => {
  res.status(401).json({ success: false, error });
};

async function verifyToken(token: string): Promise<UserClaims | null> {
  try {
    const { data, error } = await supabaseAuth.auth.getClaims(token);
    if (error || !data?.claims) return null;
    const claims = data.claims as unknown as UserClaims;
    if (!claims.sub || claims.role !== 'authenticated') return null;
    return claims;
  } catch {
    return null; // malformed token: getClaims throws instead of returning an error
  }
}

async function loadAuth(token: string): Promise<AuthInfo | 'invalid' | 'no-profile'> {
  const now = Date.now();
  const hit = cache.get(token);
  if (hit && hit.until > now) return hit.auth;

  const claims = await verifyToken(token);
  if (!claims) return 'invalid';

  const profile = await runAsUser(claims, () =>
    dbService.get<{ role: AdminRole; pharmacy_id: string | null; username: string | null }>(
      'select role, pharmacy_id, username from public.profiles where id = private.current_user_id()'
    )
  );
  if (!profile) return 'no-profile';

  const userMetadata = (claims.user_metadata ?? {}) as Record<string, unknown>;
  const auth: AuthInfo = {
    userId: claims.sub,
    email: typeof claims.email === 'string' ? claims.email : null,
    role: profile.role,
    pharmacyId: profile.pharmacy_id,
    username: profile.username,
    mustChangePassword: userMetadata.must_change_password === true,
    claims,
  };

  const expiresAt = typeof claims.exp === 'number' ? claims.exp * 1000 : now;
  if (cache.size >= MAX_CACHED) cache.clear();
  cache.set(token, { auth, until: Math.min(expiresAt, now + CACHE_MS) });
  return auth;
}

export async function requireUser(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
    if (!token) {
      unauthorized(res, 'Please sign in.');
      return;
    }

    const auth = await loadAuth(token);
    if (auth === 'invalid') {
      unauthorized(res, 'Your session has expired. Please sign in again.');
      return;
    }
    if (auth === 'no-profile') {
      res.status(403).json({
        success: false,
        error: 'This account is not set up for any pharmacy. Ask the main administrator.',
      });
      return;
    }

    req.auth = auth;
    // Everything after this point, controllers included, runs as this user.
    runAsUser(auth.claims, () => next());
  } catch (error) {
    next(error);
  }
}

export function requireMainAdmin(req: Request, res: Response, next: NextFunction): void {
  if (req.auth?.role !== 'main_admin') {
    res.status(403).json({ success: false, error: 'Only the main administrator can do this.' });
    return;
  }
  next();
}
