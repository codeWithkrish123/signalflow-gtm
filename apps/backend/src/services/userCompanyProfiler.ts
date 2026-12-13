import { portfolioRepository, CompanyPortfolioRecord } from '../db/repositories/portfolioRepository.js';
import { IcpProfileRecord } from '../db/repositories/icpRepository.js';
import { PersistedWorkflowRun } from '../db/repositories/workflowRepository.js';
import { GuildsAgentState, GuildsRunState } from './guildsAdapter.js';
import { icpWorkflowService } from './icpWorkflowService.js';

export interface UserCompanyInput {
  name: string;
  domain: string;
  productDescription?: string;
  workspaceId?: string;
  idempotencyKey?: string;
}

export type GuildsProfileRun = {
  guildName?: string;
  status: 'PENDING' | 'ACTIVE' | 'COMPLETED' | 'PARTIAL' | 'FAILED' | 'UNAVAILABLE';
  timestamp: string;
  response?: string;
  error?: string;
  agents: GuildsAgentState[];
};

export function toGuildsProfileRun(run: GuildsRunState): GuildsProfileRun {
  const status: Record<GuildsRunState['status'], GuildsProfileRun['status']> = {
    pending: 'PENDING',
    active: 'ACTIVE',
    completed: 'COMPLETED',
    partial: 'PARTIAL',
    failed: 'FAILED',
    unavailable: 'UNAVAILABLE',
  };

  return {
    guildName: run.guildName,
    status: status[run.status],
    timestamp: new Date().toISOString(),
    response: run.response,
    error: run.error,
    agents: run.agents || [],
  };
}

/**
 * Profiles the user's company (Portfolio A) using the real Guilds multi-agent pipeline
 * and live external providers (Hunter.io, Apollo, Tavily/Serper, Firecrawl, DNS, HTTP).
 * Zero hardcoded industry templates or synthetic fallbacks.
 */
export class UserCompanyProfiler {
  public async startOnboardAsync(input: UserCompanyInput): Promise<{
    workflow: PersistedWorkflowRun;
    deduplicatedFromIdempotencyKey?: boolean;
  }> {
    return icpWorkflowService.startCompanyToIcpWorkflowAsync({
      name: input.name,
      domain: input.domain,
      productDescription: input.productDescription,
      workspaceId: input.workspaceId,
      idempotencyKey: input.idempotencyKey,
    });
  }

  public async profileAndOnboard(input: UserCompanyInput): Promise<{
    portfolio: CompanyPortfolioRecord;
    suggestedIcp: IcpProfileRecord;
    workflow: PersistedWorkflowRun;
  }> {
    const result = await icpWorkflowService.runCompanyToIcpWorkflow(
      {
        name: input.name,
        domain: input.domain,
        productDescription: input.productDescription,
        workspaceId: input.workspaceId,
        idempotencyKey: input.idempotencyKey,
      },
      { persistResults: true }
    );

    if (result.workflow.status !== 'COMPLETED' || !result.portfolio || !result.draftIcp) {
      throw new Error(
        result.workflow.error_message ||
          `Guilds agent research ended with status ${result.workflow.status}. Check Agent Health Center or provider keys.`
      );
    }

    return {
      portfolio: result.portfolio,
      suggestedIcp: result.draftIcp,
      workflow: result.workflow,
    };
  }

  public getUserCompanyProfile(workspaceId = 'default'): Promise<CompanyPortfolioRecord | null> {
    return portfolioRepository.getUserCompany(workspaceId);
  }
}

export const userCompanyProfiler = new UserCompanyProfiler();
