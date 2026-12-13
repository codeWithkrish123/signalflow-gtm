import { FastifyReply } from 'fastify';
import { LlmProvider, WorkspaceCredentials } from '@signalflow/shared';
import { credentialVault, MaskedCredentialStatus } from './credentialVault.js';
import { guildsAdapter, GuildsReadinessSnapshot } from './guildsAdapter.js';
import { resolveWorkspaceLlmConfig } from './byokLlmRunner.js';

export type MissingKeyCategory = 'llm' | 'search' | 'enrichment';

export interface ByokExecutionReadiness {
  workspaceId: string;
  llmReady: boolean;
  searchReady: boolean;
  enrichmentReady: boolean;
  executionReady: boolean;
  missingCategories: MissingKeyCategory[];
  missingDetails: string[];
  guildsOnline: boolean;
  guildsReachable: boolean;
  guildsGuildFound: boolean;
  guildsMissingAgents: string[];
  guildsConnectedProviders: string[];
  guildsDefaultModel: string | null;
  directByokActive: boolean;
  masked: MaskedCredentialStatus;
  guildsReadiness: GuildsReadinessSnapshot | null;
}

export class ByokConfigurationRequiredError extends Error {
  public readonly statusCode = 412;
  public readonly code = 'BYOK_CONFIGURATION_REQUIRED';
  public readonly action = 'OPEN_BYOK_SETTINGS';
  public readonly missingCategories: MissingKeyCategory[];
  public readonly missingDetails: string[];

  constructor(missingCategories: MissingKeyCategory[], missingDetails: string[], customMessage?: string) {
    super(
      customMessage ||
        `Required BYOK API keys are missing (${missingCategories.join(', ')}). Configure keys in BYOK Settings before running SignalFlow & Guilds agents.`
    );
    this.name = 'ByokConfigurationRequiredError';
    this.missingCategories = missingCategories;
    this.missingDetails = missingDetails;
  }

  public toHttpPayload() {
    return {
      code: this.code,
      action: this.action,
      error: this.message,
      missingCategories: this.missingCategories,
      missingDetails: this.missingDetails,
    };
  }
}

export function replyWithByokGateIfRequired(err: unknown, reply: FastifyReply): boolean {
  if (err instanceof ByokConfigurationRequiredError) {
    reply.status(err.statusCode).send(err.toHttpPayload());
    return true;
  }
  return false;
}

function pickConfiguredLlmForSync(
  creds: WorkspaceCredentials,
  overrideModel?: string
): {
  llmProvider: LlmProvider;
  llmModel?: string;
  apiKey: string;
} | null {
  const effectiveCreds = overrideModel?.trim()
    ? { ...creds, llmModel: overrideModel.trim() }
    : creds;
  const resolved = resolveWorkspaceLlmConfig(effectiveCreds);
  if (!resolved) return null;
  return {
    llmProvider: resolved.provider,
    llmModel: resolved.model,
    apiKey: resolved.apiKey,
  };
}

export class ByokReadinessService {
  public shouldSyncToGuilds(): boolean {
    if (!guildsAdapter.isGuildsRemoteEnabled()) return false;
    const mode = guildsAdapter.getLlmRuntimeMode();
    if (mode === 'direct_byok') return false;
    if (guildsAdapter.isMultiUserAuthRequired() && credentialVault.isStrictIsolation()) {
      return false;
    }
    return true;
  }

  public async syncWorkspaceCredentialsWithGuilds(
    workspaceId: string,
    creds: WorkspaceCredentials,
    options: { overrideModel?: string } = {}
  ): Promise<{ synced: boolean; provider?: string; model?: string; readiness?: GuildsReadinessSnapshot }> {
    if (!this.shouldSyncToGuilds()) {
      return { synced: false };
    }

    const picked = pickConfiguredLlmForSync(creds, options.overrideModel);
    if (!picked) {
      return { synced: false };
    }

    const synced = await guildsAdapter.syncWorkspaceLlmToGuilds(picked);
    return {
      synced: true,
      provider: synced.provider,
      model: synced.model,
      readiness: synced.readiness,
    };
  }

  public async provisionGuildsForWorkspace(
    workspaceId: string = 'default',
    overrideModel?: string
  ): Promise<{
    synced: boolean;
    provider?: string;
    model?: string | null;
    readiness: GuildsReadinessSnapshot;
  }> {
    await credentialVault.hydrateWorkspace(workspaceId);
    const creds = credentialVault.getCredentials(workspaceId);
    const snapshot = await guildsAdapter.inspectGuildsReadiness();
    if (!snapshot.reachable) {
      throw new Error(snapshot.error || `Guilds orchestrator at ${snapshot.baseUrl} is unreachable.`);
    }

    const cleanOverride = overrideModel?.trim() || undefined;
    const picked = pickConfiguredLlmForSync(creds, cleanOverride);

    if (picked && this.shouldSyncToGuilds()) {
      const synced = await guildsAdapter.syncWorkspaceLlmToGuilds(picked);
      return {
        synced: true,
        provider: synced.provider,
        model: synced.model,
        readiness: synced.readiness,
      };
    }

    if (snapshot.connectedModelProviders.length === 0) {
      throw new ByokConfigurationRequiredError(
        ['llm'],
        [
          'No AI Model key (OpenRouter, OpenAI, or Gemini) is configured in this workspace or connected in Guilds. Add your AI key in BYOK Settings first.',
        ]
      );
    }

    const readiness = await guildsAdapter.ensureResearchGuildProvisioned({
      model: cleanOverride,
      updateExistingModels: Boolean(cleanOverride),
    });
    return {
      synced: false,
      model: readiness.defaultModel,
      readiness,
    };
  }

  public async evaluateReadiness(
    workspaceId: string = 'default',
    options: { checkLiveGuilds?: boolean; autoHealGuildsSync?: boolean } = {}
  ): Promise<ByokExecutionReadiness> {
    await credentialVault.hydrateWorkspace(workspaceId);
    const creds = credentialVault.getCredentials(workspaceId);
    let masked = credentialVault.getMaskedCredentials(workspaceId);
    const directByokActive = guildsAdapter.shouldUseDirectByok(workspaceId);

    const checkLiveGuilds =
      options.checkLiveGuilds ?? (guildsAdapter.isGuildsRemoteEnabled() && !directByokActive);

    let guildsReadiness: GuildsReadinessSnapshot | null = checkLiveGuilds
      ? await guildsAdapter.inspectGuildsReadiness()
      : null;

    // Self-heal Guilds provider/agents automatically if the user already has a saved LLM key in SignalFlow
    // but the Guilds container restarted and lost its in-memory/transient state.
    if (
      options.autoHealGuildsSync !== false &&
      checkLiveGuilds &&
      guildsReadiness?.reachable &&
      masked.llmConfigured &&
      this.shouldSyncToGuilds() &&
      (guildsReadiness.connectedModelProviders.length === 0 ||
        !guildsReadiness.guildFound ||
        guildsReadiness.missingAgents.length > 0)
    ) {
      const picked = pickConfiguredLlmForSync(creds);
      if (picked) {
        try {
          const synced = await guildsAdapter.syncWorkspaceLlmToGuilds(picked);
          guildsReadiness = synced.readiness;
        } catch (err: any) {
          console.warn('[ByokReadiness] Guilds auto-sync skipped:', err?.message || err);
        }
      }
    }

    masked = credentialVault.getMaskedCredentials(workspaceId);

    const guildsOnline = Boolean(
      guildsReadiness &&
        guildsReadiness.reachable &&
        guildsReadiness.connectedModelProviders.length > 0 &&
        guildsReadiness.guildFound &&
        guildsReadiness.missingAgents.length === 0
    );

    const llmReady = directByokActive
      ? masked.llmConfigured
      : guildsAdapter.isGuildsRemoteEnabled()
        ? guildsOnline
        : masked.llmConfigured;

    const searchReady = Boolean(masked.tavilyConfigured || masked.serperConfigured);
    const enrichmentReady = Boolean(masked.apolloConfigured || masked.hunterConfigured);

    const missingCategories: MissingKeyCategory[] = [];
    const missingDetails: string[] = [];

    if (!llmReady) {
      missingCategories.push('llm');
      if (guildsAdapter.isGuildsRemoteEnabled() && !directByokActive) {
        if (guildsReadiness && !guildsReadiness.reachable) {
          missingDetails.push(
            `Guilds.run orchestrator (${guildsReadiness.baseUrl}) is unreachable; connect your AI key in BYOK Settings or ensure Guilds is running.`
          );
        } else if (guildsReadiness && guildsReadiness.connectedModelProviders.length === 0) {
          missingDetails.push(
            'No AI Model key (OpenRouter, OpenAI, or Gemini) is connected with Guilds. Add your LLM key in BYOK Settings.'
          );
        } else {
          missingDetails.push(
            'Guilds 4-agent team is not provisioned yet. Save your AI key in BYOK Settings to sync and provision the 4 Guilds agents automatically.'
          );
        }
      } else {
        missingDetails.push(
          'AI Model key missing (OpenRouter, OpenAI, or Google Gemini). Add one in BYOK Settings.'
        );
      }
    }

    if (!searchReady) {
      missingCategories.push('search');
      missingDetails.push(
        'Web Search API key missing (Tavily or Serper.dev required for live company discovery and news signals).'
      );
    }

    if (!enrichmentReady) {
      missingCategories.push('enrichment');
      missingDetails.push(
        'Company / Contact Enrichment key missing (Apollo.io or Hunter.io required for verified firmographics & contacts).'
      );
    }

    return {
      workspaceId,
      llmReady,
      searchReady,
      enrichmentReady,
      executionReady: llmReady && searchReady && enrichmentReady,
      missingCategories,
      missingDetails,
      guildsOnline,
      guildsReachable: Boolean(guildsReadiness?.reachable),
      guildsGuildFound: Boolean(guildsReadiness?.guildFound),
      guildsMissingAgents: guildsReadiness?.missingAgents || [],
      guildsConnectedProviders: guildsReadiness?.connectedModelProviders || [],
      guildsDefaultModel: guildsReadiness?.defaultModel || null,
      directByokActive,
      masked,
      guildsReadiness,
    };
  }

  public async assertReadyForExecution(
    workspaceId: string = 'default',
    scope: 'full' | 'llm_only' = 'full'
  ): Promise<ByokExecutionReadiness> {
    const state = await this.evaluateReadiness(workspaceId, {
      checkLiveGuilds: true,
      autoHealGuildsSync: true,
    });

    if (scope === 'llm_only') {
      if (!state.llmReady) {
        const llmDetails = state.missingDetails.filter((d) =>
          /AI Model|Guilds/i.test(d)
        );
        throw new ByokConfigurationRequiredError(['llm'], llmDetails.length ? llmDetails : state.missingDetails);
      }
      return state;
    }

    if (!state.executionReady) {
      throw new ByokConfigurationRequiredError(state.missingCategories, state.missingDetails);
    }
    return state;
  }
}

export const byokReadinessService = new ByokReadinessService();
