import { z } from 'zod';

export const ProviderCredentialSchema = z.object({
  provider: z.enum(['apollo', 'hunter', 'tavily', 'serper', 'firecrawl', 'lusha']),
  apiKey: z.string(),
  isValid: z.boolean().default(true),
  creditsRemaining: z.number().optional(),
  lastTestedAt: z.string().optional(),
});

export type ProviderCredential = z.infer<typeof ProviderCredentialSchema>;

export const LlmProviderEnum = z.enum(['openrouter', 'openai', 'gemini']);
export type LlmProvider = z.infer<typeof LlmProviderEnum>;

export const WorkspaceCredentialsSchema = z.object({
  workspaceId: z.string(),
  apolloApiKey: z.string().optional(),
  hunterApiKey: z.string().optional(),
  tavilyApiKey: z.string().optional(),
  serperApiKey: z.string().optional(),
  firecrawlApiKey: z.string().optional(),
  openrouterApiKey: z.string().optional(),
  geminiApiKey: z.string().optional(),
  openaiApiKey: z.string().optional(),
  llmProvider: LlmProviderEnum.optional(),
  llmModel: z.string().optional(),
});

export type WorkspaceCredentials = z.infer<typeof WorkspaceCredentialsSchema>;
