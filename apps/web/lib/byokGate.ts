export interface ByokGatePrompt {
  title: string;
  missingCategories: string[];
  missingDetails: string[];
}

export function buildByokPromptFromStatus(byokStatus: any): ByokGatePrompt | null {
  if (byokStatus?.executionReady) return null;
  const details: string[] =
    Array.isArray(byokStatus?.missingDetails) && byokStatus.missingDetails.length > 0
      ? byokStatus.missingDetails
      : [
          'Configure an AI Model key (OpenRouter, OpenAI, or Google Gemini synced with Guilds), a Search API key (Tavily or Serper), and a Company/Contact key (Apollo or Hunter) in BYOK Settings before running.',
        ];
  return {
    title: 'BYOK API Keys Required Before Running Agents',
    missingCategories: Array.isArray(byokStatus?.missingCategories)
      ? byokStatus.missingCategories
      : ['llm', 'search', 'enrichment'],
    missingDetails: details,
  };
}

export async function parseByokGateResponse(res: Response): Promise<ByokGatePrompt | null> {
  if (res.status !== 412) return null;
  const data = await res.json().catch(() => ({}));
  return {
    title: 'BYOK API Keys Required Before Running Agents',
    missingCategories: Array.isArray(data?.missingCategories) ? data.missingCategories : [],
    missingDetails:
      Array.isArray(data?.missingDetails) && data.missingDetails.length > 0
        ? data.missingDetails
        : [data?.error || 'Required BYOK API keys are missing. Configure keys in BYOK Settings.'],
  };
}
