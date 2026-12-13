import { z } from 'zod';
import { CompanySchema } from './company.js';
import { ContactPersonSchema } from './contact.js';
import { TechObservationSchema } from './technographics.js';
import { SignalItemSchema } from './signals.js';
import { ScoreDetailSchema } from './scores.js';

export const JobStepEnum = z.enum([
  'INIT',
  'DNS_AND_FINGERPRINT',
  'LEAD_CONTACTS',
  'SEARCH_AND_NEWS',
  'FIRECRAWL_SCRAPE',
  'INTENT_SCORING',
  'COMPLETED',
  'FAILED'
]);

export type JobStep = z.infer<typeof JobStepEnum>;

export const DossierSchema = z.object({
  company: CompanySchema,
  contacts: z.array(ContactPersonSchema),
  technographics: z.array(TechObservationSchema),
  signals: z.array(SignalItemSchema),
  scores: ScoreDetailSchema,
  generatedAt: z.string(),
  researchSource: z.string().optional(),
  workflowRunId: z.string().optional(),
  providerDiagnostics: z.record(z.any()).optional(),
  researchedAt: z.string().optional(),
});

export type Dossier = z.infer<typeof DossierSchema>;

export const JobProgressUpdateSchema = z.object({
  jobId: z.string(),
  step: JobStepEnum,
  stepNumber: z.number(),
  totalSteps: z.number().default(5),
  message: z.string(),
  timestamp: z.string(),
  companyDomain: z.string(),
  isFinished: z.boolean().default(false),
  result: DossierSchema.optional(),
  error: z.string().optional(),
});

export type JobProgressUpdate = z.infer<typeof JobProgressUpdateSchema>;

export const BuyerReadinessEnum = z.enum([
  'ACTIVE_BUYING_EVIDENCE',
  'POTENTIAL_NEED',
  'STRONG_ICP_MATCH',
  'INSUFFICIENT_EVIDENCE',
]);

export type BuyerReadiness = z.infer<typeof BuyerReadinessEnum>;

export const AccountComparisonItemSchema = z.object({
  domain: z.string(),
  dossier: DossierSchema,
  rank: z.number(),
  readinessBadge: z.enum(['HIGH_PRIORITY', 'WARM_PROSPECT', 'NURTURE']),
  buyerReadiness: BuyerReadinessEnum.optional(),
  keyDifferentiator: z.string(),
  whyTheyNeedProduct: z.string().optional(),
  matchedNeedSignals: z.array(z.string()).default([]).optional(),
  missingEvidence: z.array(z.string()).default([]).optional(),
  recommendedOutreachPlay: z.string().optional(),
  recommendedFirstOutreachTarget: z.string(),
  matchSummary: z.string(),
});

export type AccountComparisonItem = z.infer<typeof AccountComparisonItemSchema>;

export const AccountComparisonResultSchema = z.object({
  accounts: z.array(AccountComparisonItemSchema),
  topPickDomain: z.string(),
  topPickReason: z.string(),
  comparisonNarrative: z.string().optional(),
  synthesizedBy: z.enum(['guilds-scout', 'deterministic']).optional(),
  synthesisNotice: z.string().optional(),
  comparedAt: z.string(),
});

export type AccountComparisonResult = z.infer<typeof AccountComparisonResultSchema>;
