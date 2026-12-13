'use client';

import React from 'react';
import {
  Trophy,
  ArrowRight,
  TrendingUp,
  Target,
  ShieldCheck,
  Users,
  Cpu,
  Newspaper,
  CheckCircle2,
  ExternalLink,
  Sparkles,
  Zap,
  Bot,
  AlertTriangle,
} from 'lucide-react';
import { AccountComparisonResult, AccountComparisonItem, Dossier } from '@signalflow/shared';
import { CompanyLogo } from '@/components/CompanyLogo';

interface ComparisonViewProps {
  result: AccountComparisonResult;
  onSelectDossier: (dossier: Dossier) => void;
  onBackToSearch: () => void;
  backLabel?: string;
}

export const ComparisonView: React.FC<ComparisonViewProps> = ({
  result,
  onSelectDossier,
  onBackToSearch,
  backLabel = 'New Comparison',
}) => {
  const {
    accounts,
    topPickDomain,
    topPickReason,
    comparisonNarrative,
    synthesizedBy,
    synthesisNotice,
  } = result;

  const getBadgeStyle = (badge: AccountComparisonItem['readinessBadge']) => {
    switch (badge) {
      case 'HIGH_PRIORITY':
        return 'bg-emerald-50 text-emerald-700 border-emerald-200';
      case 'WARM_PROSPECT':
        return 'bg-sky-50 text-sky-700 border-sky-200';
      default:
        return 'bg-slate-100 text-slate-600 border-slate-200';
    }
  };

  const getBuyerReadinessDisplay = (readiness?: AccountComparisonItem['buyerReadiness']) => {
    switch (readiness) {
      case 'ACTIVE_BUYING_EVIDENCE':
        return {
          label: 'Active Buying Evidence',
          className: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        };
      case 'POTENTIAL_NEED':
        return {
          label: 'Potential Need',
          className: 'bg-sky-50 text-sky-700 border-sky-200',
        };
      case 'STRONG_ICP_MATCH':
        return {
          label: 'Strong ICP Match',
          className: 'bg-indigo-50 text-indigo-700 border-indigo-200',
        };
      case 'INSUFFICIENT_EVIDENCE':
        return {
          label: 'Insufficient Evidence',
          className: 'bg-amber-50 text-amber-700 border-amber-200',
        };
      default:
        return null;
    }
  };

  const getScoreColor = (score: number) => {
    if (score >= 60) return 'text-emerald-600';
    if (score >= 35) return 'text-sky-600';
    return 'text-amber-600';
  };

  return (
    <div className="w-full max-w-7xl mx-auto my-8 space-y-8 animate-fadeIn pb-16">
      {/* Top Banner & Winner Recommendation */}
      <div className="rounded-3xl bg-gradient-to-r from-blue-900 via-indigo-900 to-slate-900 p-8 text-white shadow-2xl relative overflow-hidden border border-blue-700/40">
        <div className="absolute top-0 right-0 -mt-10 -mr-10 w-80 h-80 bg-sky-500/10 rounded-full blur-3xl pointer-events-none" />

        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 relative z-10">
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center space-x-2 px-3.5 py-1 rounded-full bg-blue-500/20 border border-blue-400/30 text-sky-300 text-xs font-semibold">
                <Trophy className="h-4 w-4 text-amber-300" />
                <span>Highest Buyer Propensity</span>
              </div>
              {synthesizedBy === 'guilds-scout' ? (
                <div className="inline-flex items-center space-x-1.5 px-3 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/30 text-emerald-200 text-xs font-semibold">
                  <Bot className="h-3.5 w-3.5" />
                  <span>Synthesized by Guilds Scout</span>
                </div>
              ) : (
                <div className="inline-flex items-center space-x-1.5 px-3 py-1 rounded-full bg-white/10 border border-white/20 text-slate-200 text-xs font-semibold">
                  <Sparkles className="h-3.5 w-3.5 text-sky-300" />
                  <span>Deterministic Baseline</span>
                </div>
              )}
            </div>
            <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
              Top Recommendation:{' '}
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-sky-300 to-amber-200">
                {topPickDomain}
              </span>
            </h2>
            <p className="text-sm text-slate-200 max-w-3xl leading-relaxed">
              {topPickReason}
            </p>
            {comparisonNarrative && comparisonNarrative !== topPickReason && (
              <p className="text-xs text-slate-300/95 max-w-3xl leading-relaxed bg-white/5 border border-white/10 rounded-xl px-3.5 py-2.5">
                {comparisonNarrative}
              </p>
            )}
            {synthesisNotice && (
              <div className="inline-flex items-center gap-2 text-[11px] text-amber-200 bg-amber-500/15 border border-amber-400/30 rounded-xl px-3 py-1.5">
                <AlertTriangle className="h-3.5 w-3.5 text-amber-300 shrink-0" />
                <span>{synthesisNotice}</span>
              </div>
            )}
          </div>

          <div className="shrink-0 flex items-center space-x-3">
            <button
              onClick={onBackToSearch}
              className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold backdrop-blur-sm border border-white/15 transition-all"
            >
              {backLabel}
            </button>
          </div>
        </div>
      </div>

      {/* Side-by-Side Accounts Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {accounts.map((item) => {
          const {
            dossier,
            rank,
            readinessBadge,
            buyerReadiness,
            keyDifferentiator,
            whyTheyNeedProduct,
            matchedNeedSignals,
            missingEvidence,
            recommendedFirstOutreachTarget,
            recommendedOutreachPlay,
          } = item;
          const isWinner = item.domain === topPickDomain;
          const buyerStatus = getBuyerReadinessDisplay(buyerReadiness);

          return (
            <div
              key={item.domain}
              className={`rounded-2xl bg-white border transition-all duration-300 flex flex-col justify-between ${
                isWinner
                  ? 'border-blue-500 shadow-xl shadow-blue-500/10 ring-2 ring-blue-500/20'
                  : 'border-slate-200/90 shadow-sm hover:shadow-md hover:border-slate-300'
              }`}
            >
              <div className="p-6 space-y-6">
                {/* Header: Rank + Badge + Company info */}
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center space-x-3">
                    <div
                      className={`h-8 w-8 rounded-lg flex items-center justify-center font-bold text-xs shrink-0 ${
                        rank === 1
                          ? 'bg-amber-100 text-amber-800 border border-amber-300'
                          : 'bg-slate-100 text-slate-700 border border-slate-200'
                      }`}
                    >
                      #{rank}
                    </div>
                    <CompanyLogo
                      name={dossier.company.name}
                      domain={item.domain}
                      logoUrl={dossier.company.logoUrl}
                      size="md"
                    />
                    <div>
                      <h3 className="font-bold text-slate-900 text-lg leading-tight flex items-center gap-1.5">
                        {dossier.company.name}
                        {isWinner && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 font-semibold uppercase">
                            Pick
                          </span>
                        )}
                      </h3>
                      <p className="text-xs text-slate-500 font-mono">{item.domain}</p>
                    </div>
                  </div>

                  <div className="flex flex-col items-end gap-1 shrink-0">
                    {buyerStatus ? (
                      <span
                        className={`px-2.5 py-1 rounded-full text-[10px] font-semibold border ${buyerStatus.className}`}
                      >
                        {buyerStatus.label}
                      </span>
                    ) : (
                      <span
                        className={`px-2.5 py-1 rounded-full text-[10px] font-semibold border ${getBadgeStyle(
                          readinessBadge
                        )}`}
                      >
                        {(readinessBadge || 'READY').replace(/_/g, ' ')}
                      </span>
                    )}
                    <span className="text-[9px] font-semibold text-slate-400 uppercase tracking-wider">
                      {(readinessBadge || 'READY').replace(/_/g, ' ')}
                    </span>
                  </div>
                </div>

                {/* Score Meters */}
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-100 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-600">Priority Score</span>
                    <span className={`text-xl font-extrabold ${getScoreColor(dossier.scores.priorityScore)}`}>
                      {dossier.scores.priorityScore}
                      <span className="text-xs text-slate-400 font-normal"> / 100</span>
                    </span>
                  </div>

                  <div className="w-full bg-slate-200 rounded-full h-2 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        dossier.scores.priorityScore >= 60
                          ? 'bg-emerald-500'
                          : dossier.scores.priorityScore >= 35
                          ? 'bg-sky-500'
                          : 'bg-amber-500'
                      }`}
                      style={{ width: `${dossier.scores.priorityScore}%` }}
                    />
                  </div>

                  <div className="grid grid-cols-3 gap-2 pt-1 text-center text-[10px]">
                    <div className="p-1.5 rounded-lg bg-white border border-slate-100">
                      <p className="text-slate-400 font-medium">ICP Fit</p>
                      <p className="font-bold text-slate-800">{dossier.scores.icpFitScore}%</p>
                    </div>
                    <div className="p-1.5 rounded-lg bg-white border border-slate-100">
                      <p className="text-slate-400 font-medium">Intent</p>
                      <p className="font-bold text-slate-800">{dossier.scores.buyingIntentScore}%</p>
                    </div>
                    <div className="p-1.5 rounded-lg bg-white border border-slate-100">
                      <p className="text-slate-400 font-medium">Confidence</p>
                      <p className="font-bold text-slate-800">{dossier.scores.dataConfidenceScore}%</p>
                    </div>
                  </div>
                </div>

                {/* Why They Need Your Product & Outreach Strategy */}
                <div className="space-y-2 text-xs">
                  <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-100 space-y-1">
                    <div className="flex items-center text-blue-900 font-semibold gap-1.5">
                      <Zap className="h-3.5 w-3.5 text-blue-600 shrink-0" />
                      <span>Why They Need Your Product</span>
                    </div>
                    <p className="text-slate-700 text-[11px] leading-relaxed">
                      {whyTheyNeedProduct || keyDifferentiator}
                    </p>
                    {whyTheyNeedProduct && keyDifferentiator && whyTheyNeedProduct !== keyDifferentiator && (
                      <p className="text-slate-500 text-[10px] leading-snug pt-1 border-t border-blue-100/80">
                        <span className="font-semibold text-slate-600">Edge:</span> {keyDifferentiator}
                      </p>
                    )}
                  </div>

                  {matchedNeedSignals && matchedNeedSignals.length > 0 && (
                    <div className="p-2.5 rounded-xl bg-emerald-50/60 border border-emerald-100 space-y-1">
                      <div className="flex items-center text-emerald-900 font-semibold gap-1.5 text-[11px]">
                        <CheckCircle2 className="h-3 w-3 text-emerald-600 shrink-0" />
                        <span>Matched Need Signals</span>
                      </div>
                      <ul className="space-y-0.5 text-[10px] text-emerald-900/90">
                        {matchedNeedSignals.slice(0, 3).map((sig, idx) => (
                          <li key={idx} className="line-clamp-1">• {sig}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {missingEvidence && missingEvidence.length > 0 && (
                    <div className="p-2.5 rounded-xl bg-amber-50/60 border border-amber-100 space-y-1">
                      <div className="flex items-center text-amber-900 font-semibold gap-1.5 text-[11px]">
                        <AlertTriangle className="h-3 w-3 text-amber-600 shrink-0" />
                        <span>Evidence Gaps</span>
                      </div>
                      <ul className="space-y-0.5 text-[10px] text-amber-800">
                        {missingEvidence.slice(0, 2).map((gap, idx) => (
                          <li key={idx} className="line-clamp-1">• {gap}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 space-y-1">
                    <div className="flex items-center text-slate-800 font-semibold gap-1.5">
                      <Target className="h-3.5 w-3.5 text-sky-600 shrink-0" />
                      <span>First Outreach Target &amp; Play</span>
                    </div>
                    <p className="text-slate-700 text-[11px] font-medium">
                      {recommendedFirstOutreachTarget}
                    </p>
                    {recommendedOutreachPlay && (
                      <p className="text-slate-500 text-[10px] leading-snug pt-1 border-t border-slate-200/60">
                        {recommendedOutreachPlay}
                      </p>
                    )}
                  </div>
                </div>

                {/* Technographics snapshot */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs text-slate-500 font-medium">
                    <span className="flex items-center gap-1">
                      <Cpu className="h-3.5 w-3.5 text-slate-400" />
                      <span>Observed Stack</span>
                    </span>
                    <span className="text-[11px] font-semibold text-slate-700">
                      {dossier.technographics.length} tools
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {dossier.technographics.slice(0, 4).map((tech) => (
                      <span
                        key={tech.name}
                        className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10px] font-medium border border-slate-200"
                      >
                        {tech.name}
                      </span>
                    ))}
                    {dossier.technographics.length > 4 && (
                      <span className="px-2 py-0.5 rounded-md bg-slate-50 text-slate-400 text-[10px] font-medium border border-slate-200">
                        +{dossier.technographics.length - 4} more
                      </span>
                    )}
                  </div>
                </div>

                {/* Signals snapshot */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs text-slate-500 font-medium">
                    <span className="flex items-center gap-1">
                      <Newspaper className="h-3.5 w-3.5 text-slate-400" />
                      <span>Latest Signal</span>
                    </span>
                    <span className="text-[11px] font-semibold text-slate-700">
                      {dossier.signals.length} total
                    </span>
                  </div>
                  {dossier.signals[0] ? (
                    <p className="text-[11px] text-slate-600 bg-slate-50 p-2 rounded-lg border border-slate-100 line-clamp-2">
                      <span className="font-semibold text-slate-800 uppercase text-[9px] mr-1.5 px-1 py-0.2 bg-slate-200 rounded">
                        {dossier.signals[0].type}
                      </span>
                      {dossier.signals[0].title}
                    </p>
                  ) : (
                    <p className="text-[11px] text-slate-400 italic">No public trigger events</p>
                  )}
                </div>
              </div>

              {/* Action Button: View Full Dossier */}
              <div className="p-4 border-t border-slate-100 bg-slate-50/50 rounded-b-2xl">
                <button
                  onClick={() => onSelectDossier(dossier)}
                  className={`w-full py-2.5 px-4 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all ${
                    isWinner
                      ? 'bg-blue-600 hover:bg-blue-700 text-white shadow-md shadow-blue-500/20'
                      : 'bg-white hover:bg-slate-100 text-slate-800 border border-slate-200'
                  }`}
                >
                  <span>Inspect Full Dossier</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
