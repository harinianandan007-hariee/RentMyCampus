import { Router } from 'express';
import { verifyBootstrap } from '../controllers/setupController.ts';
import { requireFirebaseBearerToken } from '../middleware/auth.ts';
import { rateLimit } from '../middleware/rateLimit.ts';

const router = Router();

router.post('/verify-bootstrap', rateLimit(10, 60_000), requireFirebaseBearerToken, verifyBootstrap);

export default router;
