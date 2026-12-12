// server/src/routes/pharmacyRoutes.ts

import { Router } from 'express';
import { PharmacyController } from '../controllers/pharmacyController';
import { requireMainAdmin } from '../middleware/authMiddleware';

const router = Router();
const pharmacyController = new PharmacyController();

// GET /api/pharmacies - Get all pharmacies
router.get('/', pharmacyController.getAllPharmacies);

// GET /api/pharmacies/count - Get pharmacy count
router.get('/count', pharmacyController.getPharmacyCount);

// GET /api/pharmacies/:id - Get pharmacy by ID
router.get('/:id', pharmacyController.getPharmacyById);

// Creating, editing and deleting branches: main admin only (RLS enforces it too).

// POST /api/pharmacies - Create new pharmacy
router.post('/', requireMainAdmin, pharmacyController.createPharmacy);

// PUT /api/pharmacies/:id - Update pharmacy
router.put('/:id', requireMainAdmin, pharmacyController.updatePharmacy);

// DELETE /api/pharmacies/:id - Delete pharmacy
router.delete('/:id', requireMainAdmin, pharmacyController.deletePharmacy);

// OPTIONAL: Hard delete pharmacy (use with caution)
router.delete('/:id/hard', requireMainAdmin, pharmacyController.hardDeletePharmacy);

export default router;