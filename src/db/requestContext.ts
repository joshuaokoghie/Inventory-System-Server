// src/db/requestContext.ts
//
// Carries the signed-in user's verified JWT claims through one request, so the
// database layer can run every query as that user without each controller
// passing the claims along.
import { AsyncLocalStorage } from 'async_hooks';

export interface UserClaims {
  sub: string;
  role: string;
  exp?: number;
  email?: string;
  [claim: string]: unknown;
}

const storage = new AsyncLocalStorage<UserClaims>();

export const runAsUser = <T>(claims: UserClaims, fn: () => T): T => storage.run(claims, fn);

export const currentClaims = (): UserClaims | undefined => storage.getStore();
