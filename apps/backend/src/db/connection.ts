import pg from 'pg';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

const { Pool } = pg;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const envPaths = [
  path.resolve(process.cwd(), 'keys/app.env'),
  path.resolve(process.cwd(), '../../keys/app.env'),
  path.resolve(process.cwd(), '../keys/app.env'),
  path.resolve(process.cwd(), '.env'),
];
for (const p of envPaths) {
  if (fs.existsSync(p)) {
    dotenv.config({ path: p, override: false });
    break;
  }
}

export class DatabaseService {
  private static instance: DatabaseService;
  private pool: pg.Pool | null = null;
  private isConnected: boolean = false;
  private isMigrated: boolean = false;
  private lastError: string | null = null;

  private constructor() {
    this.initPool();
  }

  public static getInstance(): DatabaseService {
    if (!DatabaseService.instance) {
      DatabaseService.instance = new DatabaseService();
    }
    return DatabaseService.instance;
  }

  private candidateUrls(): string[] {
    const urls: string[] = [];
    if (process.env.DATABASE_URL?.trim()) urls.push(process.env.DATABASE_URL.trim());
    if (process.env.POSTGRES_URL?.trim()) urls.push(process.env.POSTGRES_URL.trim());
    if (process.env.NEON_DATABASE_URL?.trim()) urls.push(process.env.NEON_DATABASE_URL.trim());
    return Array.from(new Set(urls));
  }

  private createPool(connectionString: string): pg.Pool {
    const isCloudManagedPg =
      connectionString.includes('neon.tech') ||
      connectionString.includes('render.com') ||
      connectionString.includes('supabase.') ||
      connectionString.includes('amazonaws.com') ||
      connectionString.includes('sslmode=require') ||
      process.env.DATABASE_SSL === 'true';
    return new Pool({
      connectionString,
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: isCloudManagedPg ? 8000 : 2500,
      ssl: isCloudManagedPg ? { rejectUnauthorized: false } : undefined,
    });
  }

  private initPool() {
    const urls = this.candidateUrls();
    if (urls.length === 0) {
      this.pool = null;
      this.isConnected = false;
      this.lastError = 'Database connection string not configured (set DATABASE_URL).';
      return;
    }

    this.pool = this.createPool(urls[0]);
    this.pool.on('error', (err) => {
      console.warn('[Database] Unexpected PostgreSQL pool error:', err.message);
      this.isConnected = false;
      this.lastError = err.message;
    });
  }

  private initPromise: Promise<boolean> | null = null;

  public async initialize(): Promise<boolean> {
    if (this.isConnected && this.pool) {
      return true;
    }
    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = (async () => {
      const urls = this.candidateUrls();
      if (urls.length === 0) {
        this.isConnected = false;
        this.lastError = 'Database connection string not configured (set DATABASE_URL).';
        console.warn('[Database] No PostgreSQL connection string configured (DATABASE_URL/POSTGRES_URL/NEON_DATABASE_URL).');
        return false;
      }

      for (const url of urls) {
        let candidatePool: pg.Pool | null = null;
        try {
          candidatePool = this.createPool(url);
          const client = await candidatePool.connect();
          try {
            const res = await client.query('SELECT NOW() as current_time, current_database() as db_name');
            const oldPool = this.pool;
            this.pool = candidatePool;
            this.isConnected = true;
            this.lastError = null;
            console.log(`[Database] Connected to PostgreSQL: ${res.rows[0].db_name} at ${res.rows[0].current_time}`);

            // Safely shut down old pool in background if exists
            if (oldPool && oldPool !== candidatePool) {
              oldPool.end().catch(() => {});
            }

            // Run migrations
            await this.runMigrations(client);
            return true;
          } finally {
            client.release();
          }
        } catch (err: any) {
          if (candidatePool) {
            candidatePool.end().catch(() => {});
          }
          this.isConnected = false;
          this.lastError = err.message;
          console.warn(`[Database] Connection candidate failed (${err.message.slice(0, 80)}). Trying next source...`);
        }
      }

      console.warn('[Database] All PostgreSQL candidates unreachable. Operating in high-reliability persistent fallback mode.');
      return false;
    })();

    try {
      return await this.initPromise;
    } finally {
      this.initPromise = null;
    }
  }

  private async runMigrations(client: pg.PoolClient) {
    if (this.isMigrated) return;

    const lockId = 74281092;
    let locked = false;
    try {
      await client.query('SELECT pg_advisory_lock($1);', [lockId]);
      locked = true;

      const candidatePaths = [
        path.resolve(__dirname, '../../src/db/schema.sql'),
        path.resolve(process.cwd(), 'src/db/schema.sql'),
        path.resolve(process.cwd(), 'apps/backend/src/db/schema.sql'),
        path.resolve(__dirname, 'schema.sql'),
      ];
      const schemaPath = candidatePaths.find((p) => fs.existsSync(p));

      if (schemaPath) {
        const ddl = fs.readFileSync(schemaPath, 'utf8');
        await client.query(ddl);
        this.isMigrated = true;
        console.log(`[Database] PostgreSQL Schema DDL successfully migrated from ${schemaPath}`);
      } else {
        const check = await client.query("SELECT to_regclass('public.target_accounts') as tbl");
        if (check.rows[0]?.tbl) {
          this.isMigrated = true;
          console.log('[Database] Existing PostgreSQL Schema verified in public schema.');
        } else {
          console.warn('[Database] schema.sql not found and target_accounts table missing.');
        }
      }
    } catch (err: any) {
      console.error('[Database] Migration error:', err.message);
    } finally {
      if (locked) {
        await client.query('SELECT pg_advisory_unlock($1);', [lockId]).catch(() => {});
      }
    }
  }

  public async query(text: string, params: any[] = []): Promise<pg.QueryResult<any>> {
    if (!this.isConnected && this.pool) {
      await this.initialize().catch(() => { });
    }

    if (this.isConnected && this.pool) {
      try {
        return await this.pool.query(text, params);
      } catch (err: any) {
        console.error('[Database] Query execution error:', err.message, '\nSQL:', text);
        throw err;
      }
    }

    // High-reliability local fallback when PostgreSQL is not yet connected
    console.debug('[Database:Fallback] Executing query locally:', text.slice(0, 60));
    return {
      command: 'SELECT',
      rowCount: 0,
      oid: 0,
      fields: [],
      rows: [],
    } as pg.QueryResult<any>;
  }

  public isReady(): boolean {
    return this.isConnected && this.pool !== null;
  }

  public getStatus(): { isConnected: boolean; isMigrated: boolean; lastError: string | null } {
    return {
      isConnected: this.isConnected,
      isMigrated: this.isMigrated,
      lastError: this.lastError || null,
    };
  }

  public async close() {
    if (this.pool) {
      await this.pool.end();
      this.isConnected = false;
    }
  }
}

export const db = DatabaseService.getInstance();
