import { EvidenceValidator } from '../services/evidenceValidator.js';

function cleanDomainHost(domain: string): string {
  return domain
    .toLowerCase()
    .trim()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '');
}

function readTagAttr(tag: string, attrName: string): string | undefined {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const match = tag.match(re);
  const raw = match?.[1] ?? match?.[2] ?? match?.[3];
  return raw ? raw.trim() : undefined;
}

function resolveSafeCandidate(rawUrl: string | undefined, baseWebsiteUrl: string): string | undefined {
  if (!rawUrl || /^data:/i.test(rawUrl.trim()) || /^javascript:/i.test(rawUrl.trim())) {
    return undefined;
  }
  try {
    const resolved = new URL(rawUrl.trim(), baseWebsiteUrl).toString();
    const check = EvidenceValidator.isSafeUrl(resolved);
    return check.safe ? resolved : undefined;
  } catch {
    return undefined;
  }
}

export function buildDomainFaviconFallback(domain: string): string | undefined {
  const host = cleanDomainHost(domain);
  if (!host || !host.includes('.')) return undefined;
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=128`;
}

/**
 * Resolves a verified, SSRF-safe company logo URL from Apollo organization metadata,
 * homepage icon/meta HTML tags, or a public 128px domain favicon fallback.
 */
export function resolveCompanyLogoUrl(options: {
  domain: string;
  websiteUrl?: string;
  html?: string | null;
  apolloLogoUrl?: string | null;
}): string | undefined {
  const cleanDomain = cleanDomainHost(options.domain);
  if (!cleanDomain) return undefined;

  const baseWebsite = options.websiteUrl || `https://${cleanDomain}`;

  // 1. Prefer verified Apollo org logo when available
  const safeApollo = resolveSafeCandidate(options.apolloLogoUrl || undefined, baseWebsite);
  if (safeApollo) {
    return safeApollo;
  }

  // 2. Inspect homepage <link> icon declarations & meta images
  const html = options.html || '';
  if (html) {
    const rankedIcons: Array<{ url: string; score: number }> = [];
    const linkTags = html.match(/<link\b[^>]*>/gi) || [];

    for (const tag of linkTags) {
      const rel = (readTagAttr(tag, 'rel') || '').toLowerCase();
      const href = readTagAttr(tag, 'href');
      if (!href) continue;

      const isAppleTouch = rel.includes('apple-touch-icon');
      const isIcon = rel.split(/\s+/).some((tok) => tok === 'icon' || tok === 'shortcut');
      if (!isAppleTouch && !isIcon) continue;

      const safeUrl = resolveSafeCandidate(href, baseWebsite);
      if (!safeUrl) continue;

      let score = isAppleTouch ? 100 : 50;
      const sizes = readTagAttr(tag, 'sizes') || '';
      const sizeMatch = sizes.match(/(\d+)\s*x\s*(\d+)/i);
      const maxDim = sizeMatch ? Math.max(Number(sizeMatch[1] || 0), Number(sizeMatch[2] || 0)) : 0;
      const type = (readTagAttr(tag, 'type') || '').toLowerCase();

      if (type.includes('svg') || /\.svg(?:$|\?)/i.test(safeUrl)) score += 35;
      else if (type.includes('png') || /\.png(?:$|\?)/i.test(safeUrl)) score += 20;
      else if (/\.ico(?:$|\?)/i.test(safeUrl)) score -= 15;

      if (maxDim >= 120) score += 25;
      else if (maxDim >= 64) score += 15;
      else if (maxDim > 0 && maxDim <= 24) score -= 20;

      rankedIcons.push({ url: safeUrl, score });
    }

    rankedIcons.sort((a, b) => b.score - a.score);
    if (rankedIcons[0]?.url) {
      return rankedIcons[0].url;
    }

    const metaTags = html.match(/<meta\b[^>]*>/gi) || [];
    for (const tag of metaTags) {
      const prop = (readTagAttr(tag, 'property') || readTagAttr(tag, 'name') || '').toLowerCase();
      if (prop === 'og:logo' || prop === 'twitter:image:src' || prop === 'og:image') {
        const content = readTagAttr(tag, 'content');
        const safeUrl = resolveSafeCandidate(content, baseWebsite);
        if (safeUrl) return safeUrl;
      }
    }
  }

  // 3. Public 128px favicon URL fallback (handled gracefully by <CompanyLogo /> onError)
  return buildDomainFaviconFallback(cleanDomain);
}
