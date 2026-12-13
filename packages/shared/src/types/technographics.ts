import { z } from 'zod';

export const TechCategoryEnum = z.enum([
  'Email & Productivity',
  'CRM & Marketing Automation',
  'Support & Customer Experience',
  'E-Commerce & Payments',
  'Frontend & CMS',
  'Analytics & Tracking',
  'Hosting & CDN',
  'DevOps & Infrastructure',
  'Other'
]);

export type TechCategory = z.infer<typeof TechCategoryEnum>;

export const TechObservationSchema = z.object({
  id: z.string().optional(),
  name: z.string(),
  category: TechCategoryEnum,
  status: z.enum(['Observed', 'Strong evidence', 'Possible', 'Unknown']),
  detectedVia: z.enum(['DNS_MX', 'DNS_TXT', 'DNS_CNAME', 'HTTP_HEADER', 'HTML_SCRIPT', 'CAREERS_NLP', 'BUILTWITH']),
  evidence: z.string(), // e.g. "MX record: aspmx.l.google.com" or "Script tag: js.stripe.com/v3"
  confidenceScore: z.number().min(0).max(100).optional(),
  lastSeenAt: z.string().optional(),
});

export type TechObservation = z.infer<typeof TechObservationSchema>;
