import { z } from 'zod';

export const CompanySchema = z.object({
  id: z.string().uuid().optional(),
  domain: z.string(),
  name: z.string(),
  legalName: z.string().optional(),
  description: z.string().optional(),
  industry: z.string().optional(),
  employeeRange: z.string().optional(),
  employeeCount: z.number().optional(),
  estimatedRevenue: z.string().optional(),
  foundedYear: z.number().optional(),
  headquarters: z.object({
    city: z.string().optional(),
    state: z.string().optional(),
    country: z.string().optional(),
  }).optional(),
  logoUrl: z.string().url().optional(),
  linkedinUrl: z.string().url().optional(),
  twitterUrl: z.string().url().optional(),
  websiteUrl: z.string().url(),
  lastEnrichedAt: z.string().datetime().optional(),
});

export type Company = z.infer<typeof CompanySchema>;
