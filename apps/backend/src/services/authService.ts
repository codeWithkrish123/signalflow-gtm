import crypto from 'node:crypto';
import { FastifyReply, FastifyRequest } from 'fastify';
import { db } from '../db/connection.js';
import { parseWorkspaceId } from '../utils/validation.js';
import { credentialVault } from './credentialVault.js';

export interface AuthSession {
  userId: string;
  email: string;
  displayName: string;
  workspaceId: string;
  role: string;
}

export const SESSION_COOKIE_NAME = 'sf_session';
const TOKEN_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

export class AuthService {
  private memoryUsersByEmail: Map<string, AuthSession & { passwordHash: string }> = new Map();

  public getAuthMode(): 'required' | 'optional-local' {
    const raw = (process.env.AUTH_MODE || '').trim().toLowerCase();
    if (raw === 'required') return 'required';
    if (raw === 'optional-local') return 'optional-local';
    return process.env.NODE_ENV === 'production' ? 'required' : 'optional-local';
  }

  public isAuthRequired(): boolean {
    return this.getAuthMode() === 'required';
  }

  private getJwtSecret(): string {
    const configured = (process.env.AUTH_JWT_SECRET || '').trim();
    if (configured.length >= 16) return configured;
    if (this.isAuthRequired() || process.env.NODE_ENV === 'production') {
      throw new Error('AUTH_JWT_SECRET (at least 16 characters) must be configured when AUTH_MODE=required or in production.');
    }
    return 'signalflow-local-dev-jwt-secret-key';
  }

  public hashPassword(password: string): string {
    if (!password || password.length < 8) {
      throw new Error('Password must be at least 8 characters long.');
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(password, salt, 64).toString('hex');
    return `scrypt:${salt}:${derived}`;
  }

  public verifyPassword(password: string, storedHash: string): boolean {
    const parts = storedHash.split(':');
    if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
    const [, salt, hexDigest] = parts;
    if (!salt || !hexDigest) return false;
    const candidate = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(hexDigest, 'hex');
    if (candidate.length !== expected.length) return false;
    return crypto.timingSafeEqual(candidate, expected);
  }

  private base64UrlEncode(input: Buffer | string): string {
    const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
    return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  }

  private base64UrlDecode(input: string): Buffer {
    const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
    return Buffer.from(padded, 'base64');
  }

  public signSessionToken(session: AuthSession): string {
    const now = Math.floor(Date.now() / 1000);
    const header = this.base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const payload = this.base64UrlEncode(
      JSON.stringify({
        sub: session.userId,
        email: session.email,
        displayName: session.displayName,
        workspaceId: session.workspaceId,
        role: session.role,
        iat: now,
        exp: now + TOKEN_TTL_SECONDS,
      })
    );
    const unsigned = `${header}.${payload}`;
    const sig = this.base64UrlEncode(
      crypto.createHmac('sha256', this.getJwtSecret()).update(unsigned).digest()
    );
    return `${unsigned}.${sig}`;
  }

  public verifySessionToken(token?: string | null): AuthSession | null {
    if (!token || typeof token !== 'string') return null;
    const parts = token.trim().split('.');
    if (parts.length !== 3) return null;
    const [headerB64, payloadB64, sigB64] = parts;
    if (!headerB64 || !payloadB64 || !sigB64) return null;

    try {
      const unsigned = `${headerB64}.${payloadB64}`;
      const expectedSig = this.base64UrlEncode(
        crypto.createHmac('sha256', this.getJwtSecret()).update(unsigned).digest()
      );
      const bufA = Buffer.from(sigB64, 'utf8');
      const bufB = Buffer.from(expectedSig, 'utf8');
      if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
        return null;
      }

      const payload = JSON.parse(this.base64UrlDecode(payloadB64).toString('utf8'));
      const now = Math.floor(Date.now() / 1000);
      if (!payload?.sub || !payload?.workspaceId || (payload.exp && payload.exp < now)) {
        return null;
      }

      return {
        userId: String(payload.sub),
        email: String(payload.email || ''),
        displayName: String(payload.displayName || payload.email || 'Operator'),
        workspaceId: parseWorkspaceId(payload.workspaceId),
        role: String(payload.role || 'OWNER'),
      };
    } catch {
      return null;
    }
  }

  public extractTokenFromRequest(req: FastifyRequest): string | undefined {
    const authHeader = req.headers.authorization;
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      const bearer = authHeader.slice(7).trim();
      if (bearer) return bearer;
    }

    const rawCookie = req.headers.cookie;
    if (typeof rawCookie === 'string' && rawCookie.length > 0) {
      for (const pair of rawCookie.split(';')) {
        const idx = pair.indexOf('=');
        if (idx <= 0) continue;
        const name = pair.slice(0, idx).trim();
        const val = pair.slice(idx + 1).trim();
        if (name === SESSION_COOKIE_NAME && val) {
          return decodeURIComponent(val);
        }
      }
    }
    return undefined;
  }

  public getRequestSession(req: FastifyRequest): AuthSession | null {
    const token = this.extractTokenFromRequest(req);
    return this.verifySessionToken(token);
  }

  public buildSessionCookieHeader(token: string, clear = false): string {
    const isProd = process.env.NODE_ENV === 'production';
    const parts = [
      `${SESSION_COOKIE_NAME}=${clear ? '' : encodeURIComponent(token)}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      `Max-Age=${clear ? 0 : TOKEN_TTL_SECONDS}`,
    ];
    if (isProd) {
      parts.push('Secure');
    }
    return parts.join('; ');
  }

  public async signup(input: {
    email: string;
    password: string;
    displayName?: string;
  }): Promise<{ user: AuthSession; token: string }> {
    const email = (input.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new Error('Please provide a valid email address.');
    }
    const passwordHash = this.hashPassword(input.password);
    const displayName = (input.displayName || email.split('@')[0] || 'Founder').trim().slice(0, 100);
    const userId = `usr_${crypto.randomBytes(8).toString('hex')}`;
    const workspaceId = `ws_${crypto.randomBytes(6).toString('hex')}`;

    if (db.isReady()) {
      const existing = await db.query(`SELECT id FROM gtm_users WHERE email = $1 LIMIT 1;`, [email]);
      if (existing.rows.length > 0) {
        throw new Error('An account with this email already exists.');
      }

      await db.query(
        `INSERT INTO workspaces (id, name) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING;`,
        [workspaceId, `${displayName}'s Workspace`]
      );
      await db.query(
        `INSERT INTO gtm_users (id, email, password_hash, display_name, workspace_id, role)
         VALUES ($1, $2, $3, $4, $5, 'OWNER');`,
        [userId, email, passwordHash, displayName, workspaceId]
      );
    } else if (this.isAuthRequired()) {
      throw new Error('PostgreSQL database must be connected for user registration in production.');
    } else {
      if (this.memoryUsersByEmail.has(email)) {
        throw new Error('An account with this email already exists.');
      }
      this.memoryUsersByEmail.set(email, {
        userId,
        email,
        displayName,
        workspaceId,
        role: 'OWNER',
        passwordHash,
      });
    }

    const user: AuthSession = {
      userId,
      email,
      displayName,
      workspaceId,
      role: 'OWNER',
    };
    const token = this.signSessionToken(user);
    return { user, token };
  }

  public async login(input: {
    email: string;
    password: string;
  }): Promise<{ user: AuthSession; token: string }> {
    const email = (input.email || '').trim().toLowerCase();
    const password = input.password || '';
    if (!email || !password) {
      throw new Error('Email and password are required.');
    }

    let record: (AuthSession & { passwordHash: string }) | null = null;
    if (db.isReady()) {
      const res = await db.query(
        `SELECT id, email, password_hash, display_name, workspace_id, role
         FROM gtm_users WHERE email = $1 LIMIT 1;`,
        [email]
      );
      const row = res.rows[0];
      if (row) {
        record = {
          userId: row.id,
          email: row.email,
          displayName: row.display_name,
          workspaceId: row.workspace_id,
          role: row.role || 'OWNER',
          passwordHash: row.password_hash,
        };
      }
    } else {
      record = this.memoryUsersByEmail.get(email) || null;
    }

    if (!record || !this.verifyPassword(password, record.passwordHash)) {
      throw new Error('Invalid email or password.');
    }

    const user: AuthSession = {
      userId: record.userId,
      email: record.email,
      displayName: record.displayName,
      workspaceId: record.workspaceId,
      role: record.role,
    };
    const token = this.signSessionToken(user);
    return { user, token };
  }

  /**
   * Resolves the authorized workspaceId for an incoming Fastify request.
   * - If the user holds a verified session token, strictly binds to that session's workspaceId
   *   (preventing cross-tenant spoofing via ?workspaceId= or body.workspaceId).
   * - In cloud AUTH_MODE=required, rejects unauthenticated callers with HTTP 401.
   * - In localhost optional-local mode without a session, preserves backward-compatible ?workspaceId / 'default'.
   * Also ensures the workspace's encrypted BYOK credentials are hydrated from PostgreSQL.
   */
  public async resolveAuthorizedWorkspace(
    req: FastifyRequest,
    reply: FastifyReply,
    requestedWorkspaceId?: unknown
  ): Promise<string | null> {
    const session = this.getRequestSession(req);
    let workspaceId: string;

    if (session) {
      workspaceId = session.workspaceId;
    } else if (this.isAuthRequired()) {
      reply.status(401).send({
        error: 'Authentication required',
        message: 'Sign in or create a free workspace account to access your isolated GTM pipeline.',
      });
      return null;
    } else {
      try {
        workspaceId = parseWorkspaceId(requestedWorkspaceId);
      } catch (err: any) {
        reply.status(400).send({ error: err?.message || 'Invalid workspaceId parameter' });
        return null;
      }
    }

    await credentialVault.hydrateWorkspace(workspaceId);
    return workspaceId;
  }
}

export const authService = new AuthService();
