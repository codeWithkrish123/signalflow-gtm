import { z } from 'zod';

const WORKSPACE_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;
const DOMAIN_REGEX = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i;

export function parseWorkspaceId(raw?: unknown): string {
  if (raw === undefined || raw === null || raw === '') {
    return 'default';
  }
  if (typeof raw !== 'string') {
    throw new Error('workspaceId must be a string.');
  }
  const trimmed = raw.trim();
  if (!trimmed) return 'default';
  if (!WORKSPACE_ID_REGEX.test(trimmed)) {
    throw new Error('Invalid workspaceId format. Allowed: 1-64 alphanumeric, underscore, or hyphen characters.');
  }
  return trimmed;
}

export function normalizeAndValidateDomain(raw?: unknown): string {
  if (typeof raw !== 'string') {
    throw new Error('Domain must be a string.');
  }
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .split('/')[0]
    .split('?')[0]
    .split('#')[0]
    .replace(/:\d+$/, '');

  if (!cleaned || cleaned.length > 253 || !DOMAIN_REGEX.test(cleaned)) {
    throw new Error(`Invalid domain "${raw}". Provide a valid public hostname (e.g. "acme.com").`);
  }
  return cleaned;
}

export const WorkspaceIdSchema = z
  .string()
  .trim()
  .regex(WORKSPACE_ID_REGEX, 'Invalid workspaceId format')
  .default('default');
