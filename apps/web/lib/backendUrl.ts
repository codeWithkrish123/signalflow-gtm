import fs from 'node:fs';
import path from 'node:path';

/**
 * Resolves the backend Fastify API base URL per-request (critical on Cloudflare Workers
 * where `wrangler.toml` `[vars]` / Secrets populate `process.env` during request execution).
 */
export function resolveBackendUrl(): string {
  if (process.env.BACKEND_API_URL?.trim()) {
    return process.env.BACKEND_API_URL.trim().replace(/\/+$/, '');
  }
  if (process.env.BACKEND_PORT?.trim()) {
    return `http://127.0.0.1:${process.env.BACKEND_PORT.trim()}`;
  }

  if (process.env.NODE_ENV !== 'production') {
    try {
      if (typeof fs?.existsSync === 'function') {
        const envPaths = [
          path.resolve(process.cwd(), 'keys/app.env'),
          path.resolve(process.cwd(), '../../keys/app.env'),
          path.resolve(process.cwd(), '../keys/app.env'),
          path.resolve(process.cwd(), '.env'),
          path.resolve(process.cwd(), '.env.local'),
        ];

        for (const p of envPaths) {
          if (fs.existsSync(p)) {
            const content = fs.readFileSync(p, 'utf-8');
            const matchUrl = content.match(/BACKEND_API_URL\s*=\s*([^\r\n]+)/);
            if (matchUrl && matchUrl[1].trim()) {
              return matchUrl[1].trim().replace(/\/+$/, '');
            }
            const matchPort = content.match(/(?:PORT|BACKEND_PORT)\s*=\s*(\d+)/);
            if (matchPort && matchPort[1].trim()) {
              return `http://127.0.0.1:${matchPort[1].trim()}`;
            }
          }
        }
      }
    } catch {
      // Workers / edge runtimes ignore filesystem lookups safely
    }
  }

  return 'http://127.0.0.1:4001';
}
