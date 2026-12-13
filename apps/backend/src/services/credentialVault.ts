import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { LlmProvider, WorkspaceCredentials } from '@signalflow/shared';
import { db } from '../db/connection.js';

// Load local env files cleanly without overwriting explicit runtime variables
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

export interface MaskedCredentialStatus {
  workspaceId: string;
  apolloConfigured: boolean;
  hunterConfigured: boolean;
  tavilyConfigured: boolean;
  serperConfigured: boolean;
  firecrawlConfigured: boolean;
  openrouterConfigured: boolean;
  openaiConfigured: boolean;
  geminiConfigured: boolean;
  llmConfigured: boolean;
  llmProvider: LlmProvider;
  llmModel: string;
  byokStrictIsolation: boolean;
}

class CredentialVault {
  private credentials: Map<string, WorkspaceCredentials> = new Map();
  private hydratedWorkspaces: Set<string> = new Set();
  private workspaceExplicitLlmSet: Set<string> = new Set();
  private explicitlyClearedWorkspaces: Set<string> = new Set();

  constructor() {
    if (!this.isStrictIsolation()) {
      this.credentials.set('default', this.readEnvFallbackCredentials('default'));
    }
  }

  public isStrictIsolation(): boolean {
    return String(process.env.BYOK_STRICT_ISOLATION || '').trim().toLowerCase() === 'true';
  }

  private getEncryptionKey(): Buffer {
    const rawSecret =
      (process.env.CREDENTIALS_MASTER_KEY || '').trim() ||
      (process.env.AUTH_JWT_SECRET || '').trim();

    if (!rawSecret) {
      if (process.env.NODE_ENV === 'production' || this.isStrictIsolation()) {
        throw new Error(
          'CREDENTIALS_MASTER_KEY must be configured when BYOK_STRICT_ISOLATION=true or in production.'
        );
      }
      return crypto.createHash('sha256').update('signalflow-local-dev-encryption-key').digest();
    }

    return crypto.createHash('sha256').update(rawSecret).digest();
  }

  public encryptCredentials(creds: WorkspaceCredentials): {
    encryptedPayload: string;
    iv: string;
    authTag: string;
  } {
    const key = this.getEncryptionKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const serialized = JSON.stringify(creds);
    const encrypted = Buffer.concat([cipher.update(serialized, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();

    return {
      encryptedPayload: encrypted.toString('base64'),
      iv: iv.toString('base64'),
      authTag: authTag.toString('base64'),
    };
  }

  public decryptCredentials(row: {
    encryptedPayload: string;
    iv: string;
    authTag: string;
  }): WorkspaceCredentials {
    const key = this.getEncryptionKey();
    const iv = Buffer.from(row.iv, 'base64');
    const authTag = Buffer.from(row.authTag, 'base64');
    const encrypted = Buffer.from(row.encryptedPayload, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
    return JSON.parse(decrypted) as WorkspaceCredentials;
  }

  private resolveEnvLlmProvider(): LlmProvider {
    const raw = (process.env.LLM_PROVIDER || 'openrouter').trim().toLowerCase();
    if (raw === 'openai' || raw === 'gemini' || raw === 'openrouter') return raw;
    return 'openrouter';
  }

  private readEnvFallbackCredentials(workspaceId: string): WorkspaceCredentials {
    const llmProvider = this.resolveEnvLlmProvider();
    const defaultModel =
      llmProvider === 'openai'
        ? process.env.OPENAI_MODEL || 'gpt-4o-mini'
        : llmProvider === 'gemini'
          ? process.env.GEMINI_MODEL || 'gemini-2.0-flash'
          : process.env.OPENROUTER_MODEL || 'openai/gpt-4o-mini';

    return {
      workspaceId,
      apolloApiKey: process.env.APOLLO_API_KEY || '',
      hunterApiKey: process.env.HUNTER_API_KEY || '',
      tavilyApiKey: process.env.TAVILY_API_KEY || '',
      serperApiKey: process.env.SERPER_API_KEY || '',
      firecrawlApiKey: process.env.FIRECRAWL_API_KEY || '',
      openrouterApiKey: process.env.OPENROUTER_API_KEY || '',
      geminiApiKey: process.env.GEMINI_API_KEY || '',
      openaiApiKey: process.env.OPENAI_API_KEY || '',
      llmProvider,
      llmModel: defaultModel,
    };
  }

  private emptyWorkspaceCredentials(workspaceId: string): WorkspaceCredentials {
    return {
      workspaceId,
      apolloApiKey: '',
      hunterApiKey: '',
      tavilyApiKey: '',
      serperApiKey: '',
      firecrawlApiKey: '',
      openrouterApiKey: '',
      geminiApiKey: '',
      openaiApiKey: '',
      llmProvider: 'openrouter',
      llmModel: process.env.OPENROUTER_MODEL || 'openai/gpt-4o-mini',
    };
  }

  public async hydrateWorkspace(workspaceId: string = 'default'): Promise<void> {
    if (this.hydratedWorkspaces.has(workspaceId)) return;
    if (!db.isReady()) return;

    try {
      const res = await db.query(
        `SELECT encrypted_payload, iv, auth_tag, key_metadata FROM workspace_credentials WHERE workspace_id = $1 LIMIT 1;`,
        [workspaceId]
      );
      const row = res.rows[0];
      if (row) {
        if (row.key_metadata?.explicitlyCleared === true) {
          this.explicitlyClearedWorkspaces.add(workspaceId);
          this.workspaceExplicitLlmSet.delete(workspaceId);
          this.credentials.set(workspaceId, this.emptyWorkspaceCredentials(workspaceId));
        } else {
          const decoded = this.decryptCredentials({
            encryptedPayload: row.encrypted_payload,
            iv: row.iv,
            authTag: row.auth_tag,
          });
          this.explicitlyClearedWorkspaces.delete(workspaceId);
          this.credentials.set(workspaceId, {
            ...this.emptyWorkspaceCredentials(workspaceId),
            ...decoded,
            workspaceId,
          });
          if (this.containsAnyLlmKey(decoded)) {
            this.workspaceExplicitLlmSet.add(workspaceId);
          }
        }
      }
      this.hydratedWorkspaces.add(workspaceId);
    } catch (err: any) {
      console.warn(`[CredentialVault] Failed to hydrate workspace "${workspaceId}":`, err.message);
    }
  }

  public getCredentials(workspaceId: string = 'default'): WorkspaceCredentials {
    const strict = this.isStrictIsolation();
    const cached = this.credentials.get(workspaceId);

    if (strict || this.explicitlyClearedWorkspaces.has(workspaceId)) {
      return {
        ...this.emptyWorkspaceCredentials(workspaceId),
        ...(cached || {}),
        workspaceId,
      };
    }

    const envFallback = this.readEnvFallbackCredentials(workspaceId);
    return {
      workspaceId,
      apolloApiKey: cached?.apolloApiKey || envFallback.apolloApiKey || '',
      hunterApiKey: cached?.hunterApiKey || envFallback.hunterApiKey || '',
      tavilyApiKey: cached?.tavilyApiKey || envFallback.tavilyApiKey || '',
      serperApiKey: cached?.serperApiKey || envFallback.serperApiKey || '',
      firecrawlApiKey: cached?.firecrawlApiKey || envFallback.firecrawlApiKey || '',
      openrouterApiKey: cached?.openrouterApiKey || envFallback.openrouterApiKey || '',
      geminiApiKey: cached?.geminiApiKey || envFallback.geminiApiKey || '',
      openaiApiKey: cached?.openaiApiKey || envFallback.openaiApiKey || '',
      llmProvider: cached?.llmProvider || envFallback.llmProvider || 'openrouter',
      llmModel: cached?.llmModel || envFallback.llmModel || 'openai/gpt-4o-mini',
    };
  }

  private mergeDefinedCredentials(
    workspaceId: string,
    creds: Partial<WorkspaceCredentials> & { clearKeys?: string[] }
  ): WorkspaceCredentials {
    const existing = this.getCredentials(workspaceId);
    const next: WorkspaceCredentials = {
      ...existing,
      workspaceId,
    };

    const stringKeys: Array<keyof WorkspaceCredentials> = [
      'apolloApiKey',
      'hunterApiKey',
      'tavilyApiKey',
      'serperApiKey',
      'firecrawlApiKey',
      'openrouterApiKey',
      'geminiApiKey',
      'openaiApiKey',
      'llmModel',
    ];

    for (const k of stringKeys) {
      const val = creds[k];
      if (typeof val === 'string' && val.trim().length > 0) {
        (next as any)[k] = val.trim();
      }
    }

    if (creds.llmProvider && ['openrouter', 'openai', 'gemini'].includes(creds.llmProvider)) {
      next.llmProvider = creds.llmProvider;
    }

    if (Array.isArray(creds.clearKeys)) {
      for (const keyName of creds.clearKeys) {
        if (stringKeys.includes(keyName as keyof WorkspaceCredentials)) {
          (next as any)[keyName] = '';
        }
      }
    }

    return next;
  }

  private containsAnyLlmKey(creds?: Partial<WorkspaceCredentials>): boolean {
    if (!creds) return false;
    return [creds.openrouterApiKey, creds.openaiApiKey, creds.geminiApiKey].some(
      (k) => typeof k === 'string' && k.trim().length > 5
    );
  }

  public hasExplicitLlmOverride(workspaceId: string = 'default'): boolean {
    return this.workspaceExplicitLlmSet.has(workspaceId);
  }

  public saveCredentials(
    workspaceId: string = 'default',
    creds: Partial<WorkspaceCredentials> & { clearKeys?: string[] }
  ): WorkspaceCredentials {
    const updated = this.mergeDefinedCredentials(workspaceId, creds);
    this.credentials.set(workspaceId, updated);
    this.hydratedWorkspaces.add(workspaceId);
    if (this.containsAnyLlmKey(creds)) {
      this.workspaceExplicitLlmSet.add(workspaceId);
    } else if (!this.containsAnyLlmKey(updated)) {
      this.workspaceExplicitLlmSet.delete(workspaceId);
    }
    return updated;
  }

  public async saveCredentialsAsync(
    workspaceId: string = 'default',
    creds: Partial<WorkspaceCredentials> & { clearKeys?: string[]; clearAll?: boolean }
  ): Promise<WorkspaceCredentials> {
    if (creds.clearAll) {
      return this.clearAllWorkspaceKeysAsync(workspaceId);
    }

    await this.hydrateWorkspace(workspaceId);
    const hasIncomingKeys =
      this.containsAnyLlmKey(creds) ||
      Boolean(
        creds.apolloApiKey?.trim() ||
          creds.hunterApiKey?.trim() ||
          creds.tavilyApiKey?.trim() ||
          creds.serperApiKey?.trim() ||
          creds.firecrawlApiKey?.trim()
      );
    if (hasIncomingKeys) {
      this.explicitlyClearedWorkspaces.delete(workspaceId);
    }
    const updated = this.saveCredentials(workspaceId, creds);

    if (db.isReady()) {
      const { encryptedPayload, iv, authTag } = this.encryptCredentials(updated);
      const masked = this.getMaskedCredentials(workspaceId);
      await db.query(
        `INSERT INTO workspaces (id, name) VALUES ($1, $1) ON CONFLICT (id) DO NOTHING;`,
        [workspaceId]
      );
      await db.query(
        `INSERT INTO workspace_credentials (workspace_id, encrypted_payload, iv, auth_tag, key_metadata, updated_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, NOW())
         ON CONFLICT (workspace_id) DO UPDATE SET
           encrypted_payload = EXCLUDED.encrypted_payload,
           iv = EXCLUDED.iv,
           auth_tag = EXCLUDED.auth_tag,
           key_metadata = EXCLUDED.key_metadata,
           updated_at = NOW();`,
        [
          workspaceId,
          encryptedPayload,
          iv,
          authTag,
          JSON.stringify({
            llmProvider: masked.llmProvider,
            llmModel: masked.llmModel,
            llmConfigured: masked.llmConfigured,
            explicitlyCleared: this.explicitlyClearedWorkspaces.has(workspaceId),
          }),
        ]
      );
    }

    return updated;
  }

  public async clearAllWorkspaceKeysAsync(workspaceId: string = 'default'): Promise<WorkspaceCredentials> {
    const cleared = this.emptyWorkspaceCredentials(workspaceId);
    this.explicitlyClearedWorkspaces.add(workspaceId);
    this.workspaceExplicitLlmSet.delete(workspaceId);
    this.credentials.set(workspaceId, cleared);
    this.hydratedWorkspaces.add(workspaceId);

    if (db.isReady()) {
      const { encryptedPayload, iv, authTag } = this.encryptCredentials(cleared);
      await db.query(
        `INSERT INTO workspaces (id, name) VALUES ($1, $1) ON CONFLICT (id) DO NOTHING;`,
        [workspaceId]
      );
      await db.query(
        `INSERT INTO workspace_credentials (workspace_id, encrypted_payload, iv, auth_tag, key_metadata, updated_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, NOW())
         ON CONFLICT (workspace_id) DO UPDATE SET
           encrypted_payload = EXCLUDED.encrypted_payload,
           iv = EXCLUDED.iv,
           auth_tag = EXCLUDED.auth_tag,
           key_metadata = EXCLUDED.key_metadata,
           updated_at = NOW();`,
        [
          workspaceId,
          encryptedPayload,
          iv,
          authTag,
          JSON.stringify({
            llmProvider: cleared.llmProvider,
            llmModel: cleared.llmModel,
            llmConfigured: false,
            explicitlyCleared: true,
          }),
        ]
      );
    }

    return cleared;
  }

  public clearCacheForTests(workspaceId?: string) {
    if (workspaceId) {
      this.credentials.delete(workspaceId);
      this.hydratedWorkspaces.delete(workspaceId);
      this.workspaceExplicitLlmSet.delete(workspaceId);
      this.explicitlyClearedWorkspaces.delete(workspaceId);
    } else {
      this.credentials.clear();
      this.hydratedWorkspaces.clear();
      this.workspaceExplicitLlmSet.clear();
      this.explicitlyClearedWorkspaces.clear();
      if (!this.isStrictIsolation()) {
        this.credentials.set('default', this.readEnvFallbackCredentials('default'));
      }
    }
  }

  public getMaskedCredentials(workspaceId: string = 'default'): MaskedCredentialStatus {
    const raw = this.getCredentials(workspaceId);
    const hasKey = (val?: string) => Boolean(val && val.trim().length > 5);
    const openrouterConfigured = hasKey(raw.openrouterApiKey);
    const openaiConfigured = hasKey(raw.openaiApiKey);
    const geminiConfigured = hasKey(raw.geminiApiKey);
    const llmProvider: LlmProvider = raw.llmProvider || 'openrouter';
    const llmConfigured =
      (llmProvider === 'openrouter' && openrouterConfigured) ||
      (llmProvider === 'openai' && openaiConfigured) ||
      (llmProvider === 'gemini' && geminiConfigured) ||
      openrouterConfigured ||
      openaiConfigured ||
      geminiConfigured;

    return {
      workspaceId,
      apolloConfigured: hasKey(raw.apolloApiKey),
      hunterConfigured: hasKey(raw.hunterApiKey),
      tavilyConfigured: hasKey(raw.tavilyApiKey),
      serperConfigured: hasKey(raw.serperApiKey),
      firecrawlConfigured: hasKey(raw.firecrawlApiKey),
      openrouterConfigured,
      openaiConfigured,
      geminiConfigured,
      llmConfigured,
      llmProvider,
      llmModel: raw.llmModel || 'openai/gpt-4o-mini',
      byokStrictIsolation: this.isStrictIsolation(),
    };
  }
}

export const credentialVault = new CredentialVault();
