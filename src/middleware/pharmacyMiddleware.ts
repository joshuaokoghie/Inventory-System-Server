// server/src/middleware/pharmacyMiddleware.ts
//
// Decides which branch a request works on. Runs after requireUser.
//   * A branch admin always works on their own branch; any header is ignored.
//   * The main admin picks a branch with the `x-pharmacy-id` header (the app
//     remembers the choice in the browser); without one, the first active branch.
// Nothing is stored on the server, so one person switching branch no longer
// switches it for everyone. RLS enforces the same rules in the database.

import { Request, Response, NextFunction } from 'express';
import { dbService } from '../models/database';

interface Pharmacy {
  id: string;
  name: string;
  location: string;
  address?: string;
  phone_number?: string;
  email?: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export const PharmacyMiddleware = {
  async setPharmacyFromRequest(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const auth = req.auth!;
      let pharmacy: Pharmacy | null = null;

      if (auth.role === 'branch_admin') {
        pharmacy = await getPharmacyById(auth.pharmacyId!);
        if (!pharmacy) {
          res.status(403).json({
            success: false,
            error: 'Your pharmacy is not active. Ask the main administrator.'
          });
          return;
        }
      } else {
        const requested = (req.headers['x-pharmacy-id'] as string) || (req.query.pharmacyId as string) || '';
        if (requested) pharmacy = await getPharmacyById(requested);
        if (!pharmacy) pharmacy = await getFirstActivePharmacy();
      }

      if (pharmacy) {
        req.pharmacyId = pharmacy.id;
        req.pharmacy = pharmacy;
      }
      next();
    } catch (error) {
      next(error);
    }
  },

  async getCurrentPharmacy(req: Request, res: Response): Promise<void> {
    res.json({
      success: true,
      data: req.pharmacy ?? null,
      ...(req.pharmacy ? {} : { message: 'No pharmacy available. Please create a pharmacy first.' })
    });
  },

  // Checks that the caller may work on the requested branch and returns it.
  // The browser stores the choice and sends it as x-pharmacy-id from then on.
  async switchPharmacy(req: Request, res: Response): Promise<void> {
    try {
      const { pharmacyId } = req.body;

      if (!pharmacyId) {
        res.status(400).json({ success: false, error: 'Pharmacy ID is required' });
        return;
      }

      if (req.auth!.role === 'branch_admin' && pharmacyId !== req.auth!.pharmacyId) {
        res.status(403).json({ success: false, error: 'You can only work on your own pharmacy.' });
        return;
      }

      const pharmacy = await getPharmacyById(pharmacyId);
      if (!pharmacy) {
        res.status(404).json({ success: false, error: 'Pharmacy not found' });
        return;
      }

      res.json({ success: true, data: pharmacy });
    } catch (error) {
      console.error('Error switching pharmacy:', error);
      res.status(500).json({ success: false, error: 'Failed to switch pharmacy' });
    }
  },

  async getAllPharmacies(_req: Request, res: Response): Promise<void> {
    try {
      // RLS returns only the caller's branch for a branch admin, all for the main admin.
      const pharmacies = await dbService.all<Pharmacy>(
        'SELECT * FROM pharmacies WHERE is_active = true ORDER BY created_at'
      );
      res.json({ success: true, data: pharmacies });
    } catch (error) {
      console.error('Error getting all pharmacies:', error);
      res.status(500).json({ success: false, error: 'Failed to get pharmacies' });
    }
  }
};

async function getPharmacyById(id: string): Promise<Pharmacy | null> {
  const pharmacy = await dbService.get<Pharmacy>(
    'SELECT * FROM pharmacies WHERE id = $1 AND is_active = true',
    [id]
  );
  return pharmacy || null;
}

async function getFirstActivePharmacy(): Promise<Pharmacy | null> {
  const pharmacy = await dbService.get<Pharmacy>(
    'SELECT * FROM pharmacies WHERE is_active = true ORDER BY created_at LIMIT 1'
  );
  return pharmacy || null;
}

// Extend Express Request type to include pharmacy info
declare global {
  namespace Express {
    interface Request {
      pharmacyId?: string;
      pharmacy?: Pharmacy;
    }
  }
}
