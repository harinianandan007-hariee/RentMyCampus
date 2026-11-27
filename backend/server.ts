import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { securityHeaders } from './src/middleware/securityHeaders.ts';
import authRoutes from './src/routes/authRoutes.ts';
import healthRoutes from './src/routes/healthRoutes.ts';
import setupRoutes from './src/routes/setupRoutes.ts';
import { ensureFirebaseAdminInitialized, PORT } from './src/utils/config.ts';

ensureFirebaseAdminInitialized();

async function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(securityHeaders);
  app.use(express.json({ limit: '2mb' }));

  app.use('/api', healthRoutes);
  app.use('/api/auth', authRoutes);
  app.use('/api/setup', setupRoutes);

  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.resolve('dist'));
  if (isProd) {
    app.use(express.static(path.resolve('dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve('dist/index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`RentMyCampus (Firebase) server listening on http://0.0.0.0:${PORT}`);
  });
}

createApp();
