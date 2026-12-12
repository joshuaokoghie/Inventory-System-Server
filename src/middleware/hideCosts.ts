// src/middleware/hideCosts.ts
//
// Profit and buying prices are for the owner (main admin). Branch admins can
// sell and see their sales history, but responses to them leave those fields
// out, so the cashier's history never carries ledger figures.
import { Request, Response, NextFunction } from 'express';

const OWNER_ONLY_FIELD = /profit|buy_?price/i;

function stripCosts(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripCosts);
  if (value && typeof value === 'object' && !(value instanceof Date) && !Buffer.isBuffer(value)) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([key]) => !OWNER_ONLY_FIELD.test(key))
        .map(([key, v]) => [key, stripCosts(v)])
    );
  }
  return value;
}

export function hideCostsFromBranchAdmins(req: Request, res: Response, next: NextFunction): void {
  if (req.auth?.role === 'main_admin') {
    next();
    return;
  }
  const json = res.json.bind(res);
  res.json = (body?: unknown) => json(stripCosts(body));
  next();
}
