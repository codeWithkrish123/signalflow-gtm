export interface MailtoBuildParams {
  to: string;
  subject?: string | null;
  body?: string | null;
  hook?: string | null;
  callToAction?: string | null;
  companyName?: string | null;
}

/**
 * Validates that an external link uses http/https so UI anchors never emit javascript: or data: URIs.
 */
export function isSafeHttpUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const normalized = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : trimmed.includes('.') && !trimmed.includes(' ')
      ? `https://${trimmed}`
      : trimmed;
  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.hostname.includes('..')) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function compactHostLabel(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, '');
  } catch {
    return rawUrl;
  }
}

/**
 * Builds a length-safe mailto: URI pre-filled with the researched outreach subject & body.
 */
export function buildMailtoHref(params: MailtoBuildParams): string {
  const email = (params.to || '').trim();
  const subject =
    params.subject?.trim() ||
    (params.companyName ? `Quick idea for ${params.companyName}` : 'Quick intro');

  const sections: string[] = [];
  const hook = params.hook?.trim() || '';
  const body = params.body?.trim() || '';
  const cta = params.callToAction?.trim() || '';

  if (hook && !body.includes(hook)) {
    sections.push(hook);
  }
  if (body) {
    sections.push(body);
  }
  if (cta && !body.includes(cta)) {
    sections.push(cta);
  }

  let composedBody = sections.join('\n\n').trim();
  if (composedBody.length > 1650) {
    composedBody = `${composedBody.slice(0, 1647)}...`;
  }

  const queryParts: string[] = [];
  if (subject) queryParts.push(`subject=${encodeURIComponent(subject)}`);
  if (composedBody) queryParts.push(`body=${encodeURIComponent(composedBody)}`);

  return `mailto:${encodeURIComponent(email)}${queryParts.length ? `?${queryParts.join('&')}` : ''}`;
}
