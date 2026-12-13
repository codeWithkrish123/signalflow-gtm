import { z } from 'zod';

export const SignalTypeEnum = z.enum([
  'HIRING',
  'FUNDING',
  'LEADERSHIP_CHANGE',
  'TECH_CHANGE',
  'PRODUCT_LAUNCH',
  'EXPANSION',
  'CHALLENGE_OR_PAIN',
  'PARTNERSHIP',
  'GENERAL_NEWS'
]);

export type SignalType = z.infer<typeof SignalTypeEnum>;

export const SignalItemSchema = z.object({
  id: z.string().optional(),
  type: SignalTypeEnum,
  title: z.string(),
  summary: z.string(),
  sourceUrl: z.string().url(),
  publisher: z.string().optional(),
  publishedAt: z.string(), // ISO date
  discoveredAt: z.string(),
  confidence: z.number().min(0).max(100).default(80),
  relevanceScore: z.number().min(0).max(100).default(70),
  excerptQuote: z.string().optional(),
});

export type SignalItem = z.infer<typeof SignalItemSchema>;
