'use client';

import React, { useEffect, useMemo, useState } from 'react';

export interface CompanyLogoProps {
  name?: string | null;
  domain?: string | null;
  logoUrl?: string | null;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES: Record<'sm' | 'md' | 'lg', { box: string; text: string }> = {
  sm: { box: 'h-8 w-8 rounded-lg', text: 'text-xs' },
  md: { box: 'h-10 w-10 rounded-xl', text: 'text-sm' },
  lg: { box: 'h-16 w-16 rounded-2xl', text: 'text-2xl' },
};

function cleanDomainHost(domain?: string | null): string {
  if (!domain) return '';
  return domain
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .split('/')[0]
    .split('?')[0]
    .trim();
}

function isRenderableImageUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  return /^https?:\/\/[^\s]+$/i.test(url.trim());
}

export const CompanyLogo: React.FC<CompanyLogoProps> = ({
  name,
  domain,
  logoUrl,
  size = 'md',
  className = '',
}) => {
  const host = useMemo(() => cleanDomainHost(domain), [domain]);
  const s2Favicon = useMemo(
    () => (host ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=128` : ''),
    [host]
  );

  const candidates = useMemo(() => {
    const list: string[] = [];
    if (isRenderableImageUrl(logoUrl)) {
      list.push(logoUrl!.trim());
    }
    if (s2Favicon && !list.includes(s2Favicon)) {
      list.push(s2Favicon);
    }
    return list;
  }, [logoUrl, s2Favicon]);

  const [candidateIdx, setCandidateIdx] = useState(0);

  useEffect(() => {
    setCandidateIdx(0);
  }, [logoUrl, host]);

  const activeSrc = candidateIdx < candidates.length ? candidates[candidateIdx] : null;
  const dims = SIZE_CLASSES[size];
  const initial = (name?.trim() || host || 'C').charAt(0).toUpperCase();

  if (!activeSrc) {
    return (
      <div
        className={`${dims.box} bg-gradient-to-tr from-blue-600 via-sky-500 to-indigo-600 flex items-center justify-center text-white font-bold shadow-sm shrink-0 select-none ${dims.text} ${className}`}
        title={name || host || 'Company'}
      >
        {initial}
      </div>
    );
  }

  return (
    <div
      className={`${dims.box} bg-white border border-slate-200/90 shadow-sm flex items-center justify-center overflow-hidden p-1 shrink-0 ${className}`}
      title={name || host || 'Company logo'}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={activeSrc}
        alt={`${name || host || 'Company'} logo`}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setCandidateIdx((prev) => prev + 1)}
        className="h-full w-full object-contain rounded-[inherit]"
      />
    </div>
  );
};
