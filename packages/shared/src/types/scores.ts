import { z } from 'zod';
import { SignalItemSchema } from './signals.js';

export const ICPProfileSchema = z.object({
  id: z.string().optional(),
  name: z.string().default('Default ICP'),
  serviceOffering: z.string().describe('What service or product the user sells, e.g. "AI customer support automation"'),
  targetIndustries: z.array(z.string()).default([]),
  targetEmployeeRange: z.array(z.string()).default(['10-50', '50-200', '200-500']),
  targetRoles: z.array(z.string()).default(['CEO', 'Founder', 'VP Sales', 'Head of Customer Experience', 'CTO']),
  requiredTechnologies: z.array(z.string()).default([]),
  negativeTechnologies: z.array(z.string()).default([]),
  weightFit: z.number().default(0.4),
  weightIntent: z.number().default(0.6),
});

export type ICPProfile = z.infer<typeof ICPProfileSchema>;

export const ScoreDetailSchema = z.object({
  icpFitScore: z.number().min(0).max(100),
  buyingIntentScore: z.number().min(0).max(100),
  dataConfidenceScore: z.number().min(0).max(100),
  priorityScore: z.number().min(0).max(100),
  
  fitBreakdown: z.object({
    industryFit: z.number().optional(),
    sizeFit: z.number().optional(),
    techFit: z.number().optional(),
    roleFit: z.number().optional(),
    notes: z.array(z.string()),
  }),

  intentBreakdown: z.object({
    rawSignalCount: z.number(),
    decayedPoints: z.number(),
    topSignals: z.array(SignalItemSchema),
    notes: z.array(z.string()),
  }),

  confidenceBreakdown: z.object({
    verifiedEmailRatio: z.number().optional(),
    freshnessScore: z.number().optional(),
    sourceDiversity: z.number().optional(),
    notes: z.array(z.string()),
  }),

  recommendedAngle: z.string(),
  suggestedColdEmail: z.object({
    subject: z.string(),
    hook: z.string(),
    body: z.string(),
    callToAction: z.string(),
  }).optional(),
  
  calculatedAt: z.string(),
  scoringVersion: z.string().default('v1.0-halflife'),
});

export type ScoreDetail = z.infer<typeof ScoreDetailSchema>;
