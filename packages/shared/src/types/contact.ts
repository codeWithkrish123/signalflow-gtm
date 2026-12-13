import { z } from 'zod';

export const ContactPointSchema = z.object({
  id: z.string().optional(),
  type: z.enum(['email', 'phone', 'linkedin']),
  value: z.string(),
  verificationStatus: z.enum(['verified', 'guessed', 'unverified', 'catch_all', 'invalid']),
  source: z.string(), // e.g. 'Apollo', 'Hunter', 'Pattern'
  lastVerifiedAt: z.string().optional(),
});

export const ContactPersonSchema = z.object({
  id: z.string().optional(),
  companyDomain: z.string(),
  fullName: z.string(),
  firstName: z.string().optional(),
  lastName: z.string().optional(),
  title: z.string(),
  department: z.string().optional(),
  seniority: z.enum(['C-Level', 'VP', 'Director', 'Manager', 'Individual Contributor', 'Other']).optional(),
  linkedinUrl: z.string().optional(),
  contactPoints: z.array(ContactPointSchema),
  confidenceScore: z.number().min(0).max(100).optional(),
});

export type ContactPoint = z.infer<typeof ContactPointSchema>;
export type ContactPerson = z.infer<typeof ContactPersonSchema>;
