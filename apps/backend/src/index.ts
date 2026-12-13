import Fastify from 'fastify';
import cors from '@fastify/cors';
import dotenv from 'dotenv';
import { registerEnrichmentRoutes } from './routes/enrichment.js';
import { registerMcpRoutes } from './routes/mcpRoutes.js';
import { registerGtmRoutes } from './routes/gtmRoutes.js';
import { monitoringService } from './services/monitoringService.js';
import { db } from './db/connection.js';

import fs from 'fs';
import path from 'path';

// Check potential paths for keys/app.env or .env
const envPaths = [
  path.resolve(process.cwd(), 'keys/app.env'),
  path.resolve(process.cwd(), '../../keys/app.env'),
  path.resolve(process.cwd(), '../keys/app.env'),
  path.resolve(process.cwd(), '.env'),
  path.resolve(process.cwd(), '../../.env'),
];

for (const p of envPaths) {
  if (fs.existsSync(p)) {
    dotenv.config({ path: p, override: false });
  }
}


const PORT = parseInt(process.env.PORT || '4000', 10);
const HOST = process.env.HOST || '0.0.0.0';

async function bootstrap() {
  const server = Fastify({
    logger: {
      level: process.env.LOG_LEVEL || 'info',
    },
  });

  const isProd = process.env.NODE_ENV === 'production';
  const authMode = (process.env.AUTH_MODE || 'optional-local').trim();
  const llmRuntimeMode = (process.env.LLM_RUNTIME_MODE || '').trim() || 'guilds';

  if (authMode === 'required') {
    const missingSecrets: string[] = [];
    if (!process.env.AUTH_JWT_SECRET?.trim()) missingSecrets.push('AUTH_JWT_SECRET');
    if (!process.env.CREDENTIALS_MASTER_KEY?.trim()) missingSecrets.push('CREDENTIALS_MASTER_KEY');
    if (missingSecrets.length > 0) {
      const msg = `SECURITY_MISCONFIGURATION: AUTH_MODE=required requires ${missingSecrets.join(', ')} to be set.`;
      if (isProd) {
        throw new Error(msg);
      }
      console.warn(`[Security] ${msg} Using ephemeral/dev fallback in non-production only.`);
    }
  }

  const allowedOriginsRaw = (process.env.ALLOWED_ORIGINS || '').trim();
  const allowedOrigins = allowedOriginsRaw
    ? allowedOriginsRaw.split(',').map((o) => o.trim()).filter(Boolean)
    : [];

  if (isProd && allowedOrigins.length === 0) {
    console.warn('[Security] ALLOWED_ORIGINS is empty in production; cross-origin CORS headers disabled (Cloudflare BFF proxy remains active).');
  }

  await server.register(cors, {
    origin: allowedOrigins.length > 0 ? allowedOrigins : !isProd,
    credentials: true,
  });

  server.get('/', async () => ({
    status: 'ok',
    service: 'SignalFlow GTM Backend',
    health: '/health',
    timestamp: new Date().toISOString(),
  }));

  server.get('/health', async () => ({
    status: 'ok',
    service: 'SignalFlow GTM Backend',
    dbConnected: db.getStatus().isConnected,
    authMode,
    llmRuntimeMode,
    guildsIntegrationEnabled: process.env.GUILDS_INTEGRATION_ENABLED === 'true',
    timestamp: new Date().toISOString(),
  }));

  // Initialize Database connection and auto-run schema migrations
  await db.initialize();

  await registerEnrichmentRoutes(server);
  await registerMcpRoutes(server);
  await registerGtmRoutes(server);

  // Start background monitoring worker (runs due account checks periodically)
  monitoringService.startBackgroundWorker(60);

  process.on('uncaughtException', (err: any) => {
    if (err?.code === 'ECONNRESET' || err?.code === 'EPIPE' || err?.message?.includes('aborted')) {
      return; // Client aborted connection, safely ignore
    }
    console.error('Uncaught Exception:', err);
  });

  process.on('unhandledRejection', (reason) => {
    console.error('Unhandled Rejection:', reason);
  });

  try {
    const address = await server.listen({ port: PORT, host: HOST });
    server.log.info(`SignalFlow Backend listening on http://localhost:${PORT} (bind: ${address})`);
  } catch (err) {
    server.log.error(err);
    process.exit(1);
  }
}

bootstrap();
// Triggered dev reload with database config updated
