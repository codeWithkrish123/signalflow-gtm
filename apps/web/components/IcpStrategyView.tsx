'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Target,
  SlidersHorizontal,
  CheckCircle2,
  XCircle,
  Building2,
  Sparkles,
  History,
  Save,
  ArrowRight,
  Clock,
  ShieldCheck,
  AlertTriangle,
} from 'lucide-react';

interface IcpStrategyViewProps {
  icp: any;
  versions?: any[];
  onSaveIcp: (updated: any) => Promise<void>;
  onApproveIcp?: (id: string) => Promise<void>;
  onRejectIcp?: (id: string, reason?: string) => Promise<void>;
  onGoToSearch: () => void;
}

function toFormState(profile: any) {
  return {
    name: profile?.name || 'Target Enterprise ICP (v1)',
    service_offering: profile?.service_offering || 'Enterprise Software Solutions',
    target_industries: (profile?.target_industries || ['B2B SaaS', 'Technology', 'FinTech']).join(', '),
    target_employee_ranges: (profile?.target_employee_ranges || ['50-200', '200-500']).join(', '),
    target_roles: (
      profile?.target_roles || ['CTO', 'VP of Engineering', 'Director of Technology', 'Founder']
    ).join(', '),
    required_technologies: (profile?.required_technologies || ['Cloud Infrastructure']).join(', '),
    buying_triggers: (
      profile?.buying_triggers || [
        'Active engineering or leadership hiring',
        'Recent tech stack migration or infrastructure expansion',
        'Funding round or rapid team expansion',
      ]
    ).join('\n'),
    disqualification_rules: (
      profile?.disqualification_rules || [
        'Non-digital businesses with no modern technical footprint',
        'Companies with fewer than 10 employees',
      ]
    ).join('\n'),
    weight_fit: Number(profile?.weight_fit ?? 0.4),
    weight_intent: Number(profile?.weight_intent ?? 0.6),
  };
}

export const IcpStrategyView: React.FC<IcpStrategyViewProps> = ({
  icp,
  versions = [],
  onSaveIcp,
  onApproveIcp,
  onRejectIcp,
  onGoToSearch,
}) => {
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);

  const pendingDraft = useMemo(
    () => versions.find((v) => v?.status === 'PENDING_APPROVAL') || null,
    [versions]
  );

  const displayIcp = useMemo(() => {
    if (selectedVersionId) {
      const match = versions.find((v) => v.id === selectedVersionId);
      if (match) return match;
    }
    return icp || pendingDraft || versions[0] || null;
  }, [icp, versions, pendingDraft, selectedVersionId]);

  const [formData, setFormData] = useState(() => toFormState(displayIcp));
  const [isSavedNotice, setIsSavedNotice] = useState(false);
  const [isActionLoading, setIsActionLoading] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  useEffect(() => {
    setFormData(toFormState(displayIcp));
  }, [displayIcp]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSaveIcp({
      ...displayIcp,
      name: formData.name,
      service_offering: formData.service_offering,
      target_industries: formData.target_industries
        .split(',')
        .map((s: string) => s.trim())
        .filter(Boolean),
      target_employee_ranges: formData.target_employee_ranges
        .split(',')
        .map((s: string) => s.trim())
        .filter(Boolean),
      target_roles: formData.target_roles
        .split(',')
        .map((s: string) => s.trim())
        .filter(Boolean),
      required_technologies: formData.required_technologies
        .split(',')
        .map((s: string) => s.trim())
        .filter(Boolean),
      buying_triggers: formData.buying_triggers
        .split('\n')
        .map((s: string) => s.trim())
        .filter(Boolean),
      disqualification_rules: formData.disqualification_rules
        .split('\n')
        .map((s: string) => s.trim())
        .filter(Boolean),
      weight_fit: formData.weight_fit,
      weight_intent: formData.weight_intent,
      status: displayIcp?.status || 'APPROVED',
    });
    setIsSavedNotice(true);
    setTimeout(() => setIsSavedNotice(false), 3000);
  };

  const handleApprove = async () => {
    if (!displayIcp?.id || !onApproveIcp) return;
    setIsActionLoading(true);
    setStatusNotice(null);
    try {
      await onApproveIcp(displayIcp.id);
      setStatusNotice(`Approved version ${displayIcp.version || 1} and activated it for campaigns.`);
    } finally {
      setIsActionLoading(false);
    }
  };

  const handleReject = async () => {
    if (!displayIcp?.id || !onRejectIcp) return;
    setIsActionLoading(true);
    setStatusNotice(null);
    try {
      await onRejectIcp(displayIcp.id, 'Rejected by operator during ICP review');
      setStatusNotice(`Rejected ICP version ${displayIcp.version || 1}.`);
    } finally {
      setIsActionLoading(false);
    }
  };

  const currentStatus: string =
    displayIcp?.status || (displayIcp?.is_active ? 'APPROVED' : 'PENDING_APPROVAL');

  const renderStatusPill = (status: string, isActive?: boolean) => {
    if (status === 'PENDING_APPROVAL') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
          <Clock className="h-3 w-3 text-amber-600" />
          Pending Approval
        </span>
      );
    }
    if (status === 'REJECTED') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
          <XCircle className="h-3 w-3 text-rose-600" />
          Rejected
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
        <ShieldCheck className="h-3 w-3 text-emerald-600" />
        {isActive ? 'Approved & Active' : 'Approved'}
      </span>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div>
          <div className="flex items-center space-x-3">
            <div className="h-10 w-10 rounded-xl bg-gradient-to-tr from-sky-500 to-blue-600 flex items-center justify-center text-white shadow-md shadow-sky-500/20">
              <Target className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-xl font-extrabold text-slate-900 tracking-tight">
                  Ideal Customer Profile (ICP) Strategy
                </h1>
                {displayIcp && renderStatusPill(currentStatus, displayIcp.is_active)}
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                {displayIcp
                  ? `${displayIcp.name} · v${displayIcp.version || 1}`
                  : 'Derived from Company Portfolio · Approve a draft before running discovery campaigns'}
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center flex-wrap gap-2.5">
          {isSavedNotice && (
            <span className="text-xs font-semibold text-emerald-600 bg-emerald-50 px-3 py-1.5 rounded-xl border border-emerald-200 animate-fade-in flex items-center">
              <CheckCircle2 className="h-3.5 w-3.5 mr-1" /> ICP Saved
            </span>
          )}
          {displayIcp?.id && currentStatus !== 'APPROVED' && onApproveIcp && (
            <button
              type="button"
              onClick={handleApprove}
              disabled={isActionLoading}
              className="flex items-center space-x-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm transition-all disabled:opacity-50"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Approve & Activate</span>
            </button>
          )}
          {displayIcp?.id && currentStatus === 'PENDING_APPROVAL' && onRejectIcp && (
            <button
              type="button"
              onClick={handleReject}
              disabled={isActionLoading}
              className="flex items-center space-x-1.5 px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-semibold transition-all disabled:opacity-50"
            >
              <XCircle className="h-3.5 w-3.5" />
              <span>Reject Draft</span>
            </button>
          )}
          <button
            onClick={handleSave}
            className="flex items-center space-x-2 px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-medium text-slate-800 transition-all"
          >
            <Save className="h-3.5 w-3.5" />
            <span>Save Strategy</span>
          </button>
          <button
            onClick={onGoToSearch}
            className="flex items-center space-x-2 px-4 py-2 rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 hover:from-blue-700 hover:to-sky-600 text-white text-xs font-semibold shadow-md shadow-sky-500/20 transition-all"
          >
            <span>Launch Natural Search</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Pending Draft Banner when inspecting another version */}
      {pendingDraft && displayIcp?.id !== pendingDraft.id && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
            <span>
              <strong>New Scout Draft (v{pendingDraft.version}) Pending Approval:</strong> Review{' '}
              <span className="font-semibold">{pendingDraft.name}</span> before activating it for search campaigns.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setSelectedVersionId(pendingDraft.id)}
            className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-semibold shrink-0"
          >
            Inspect Draft
          </button>
        </div>
      )}

      {currentStatus === 'APPROVED' && displayIcp?.id && (
        <div className="p-4 rounded-2xl bg-emerald-50/80 border border-emerald-200 text-emerald-900 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
            <span>
              <strong>Approved &amp; Active ICP (v{displayIcp.version || 1}):</strong> Lead discovery campaigns and Target Buyer Comparisons will anchor scoring and triggers to{' '}
              <span className="font-semibold">{displayIcp.name}</span>.
            </span>
          </div>
          <button
            type="button"
            onClick={onGoToSearch}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold shrink-0 transition-colors"
          >
            <span>Launch Natural-Language Search</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {statusNotice && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
          <span>{statusNotice}</span>
        </div>
      )}

      {/* Main Grid */}
      <form onSubmit={handleSave} className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column: Criteria (2 cols) */}
        <div className="lg:col-span-2 space-y-6">
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-6 space-y-5">
            <h3 className="text-sm font-bold text-slate-900 flex items-center space-x-2">
              <Building2 className="h-4 w-4 text-sky-600" />
              <span>Target Company Firmographics & Roles</span>
            </h3>

            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    ICP Profile Name
                  </label>
                  <input
                    type="text"
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs focus:ring-2 focus:ring-sky-500 outline-none text-slate-800 font-medium"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Core Offering / Product Context
                  </label>
                  <input
                    type="text"
                    value={formData.service_offering}
                    onChange={(e) => setFormData({ ...formData, service_offering: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs focus:ring-2 focus:ring-sky-500 outline-none text-slate-800 font-medium"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Target Industries (Comma-separated)
                </label>
                <input
                  type="text"
                  value={formData.target_industries}
                  onChange={(e) => setFormData({ ...formData, target_industries: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs focus:ring-2 focus:ring-sky-500 outline-none text-slate-800 font-medium"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Employee Scale Ranges
                  </label>
                  <input
                    type="text"
                    value={formData.target_employee_ranges}
                    onChange={(e) =>
                      setFormData({ ...formData, target_employee_ranges: e.target.value })
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs focus:ring-2 focus:ring-sky-500 outline-none text-slate-800 font-medium"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Required Tech Stacks
                  </label>
                  <input
                    type="text"
                    value={formData.required_technologies}
                    onChange={(e) =>
                      setFormData({ ...formData, required_technologies: e.target.value })
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs focus:ring-2 focus:ring-sky-500 outline-none text-slate-800 font-medium"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Target Decision-Maker Titles (Comma-separated)
                </label>
                <input
                  type="text"
                  value={formData.target_roles}
                  onChange={(e) => setFormData({ ...formData, target_roles: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs focus:ring-2 focus:ring-sky-500 outline-none text-slate-800 font-medium"
                />
              </div>
            </div>
          </div>

          {/* Buying Triggers & Disqualifications */}
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-6 space-y-5">
            <h3 className="text-sm font-bold text-slate-900 flex items-center space-x-2">
              <Sparkles className="h-4 w-4 text-amber-500" />
              <span>Buying Signals & Exclusion Rules</span>
            </h3>

            <div className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  High-Intent Buying Triggers (1 per line — matched against public ATS & news)
                </label>
                <textarea
                  rows={4}
                  value={formData.buying_triggers}
                  onChange={(e) => setFormData({ ...formData, buying_triggers: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs focus:ring-2 focus:ring-sky-500 outline-none text-slate-800 leading-relaxed font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Disqualification Rules (Exclusions)
                </label>
                <textarea
                  rows={3}
                  value={formData.disqualification_rules}
                  onChange={(e) =>
                    setFormData({ ...formData, disqualification_rules: e.target.value })
                  }
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs focus:ring-2 focus:ring-rose-500 outline-none text-slate-800 leading-relaxed font-mono"
                />
              </div>

              {Array.isArray(displayIcp?.assumptions) && displayIcp.assumptions.length > 0 && (
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1.5">
                  <span className="text-[11px] font-bold text-slate-700 block">
                    Scout Explicit Assumptions ({displayIcp.assumptions.length})
                  </span>
                  <ul className="list-disc pl-4 space-y-1 text-[11px] text-slate-600">
                    {displayIcp.assumptions.map((item: string, idx: number) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right Column: Scoring Calibration & Versions (1 col) */}
        <div className="space-y-6">
          {/* Scoring Weight Calibration */}
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-6 space-y-5">
            <div className="flex items-center space-x-2">
              <SlidersHorizontal className="h-4 w-4 text-blue-600" />
              <h3 className="text-sm font-bold text-slate-900">Scoring Model Weights</h3>
            </div>
            <p className="text-xs text-slate-500 leading-relaxed">
              Formula:{' '}
              <span className="font-mono font-semibold text-slate-700">
                Priority = ({Math.round(formData.weight_fit * 100)}% Fit) + (
                {Math.round(formData.weight_intent * 100)}% Intent)
              </span>
            </p>

            <div className="space-y-4 pt-2">
              <div>
                <div className="flex justify-between text-xs font-medium text-slate-700 mb-1">
                  <span>ICP Fit Weight</span>
                  <span className="font-mono font-bold text-sky-600">
                    {Math.round(formData.weight_fit * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min="0.1"
                  max="0.9"
                  step="0.05"
                  value={formData.weight_fit}
                  onChange={(e) => {
                    const f = parseFloat(e.target.value);
                    setFormData({
                      ...formData,
                      weight_fit: f,
                      weight_intent: parseFloat((1 - f).toFixed(2)),
                    });
                  }}
                  className="w-full accent-sky-600"
                />
              </div>

              <div>
                <div className="flex justify-between text-xs font-medium text-slate-700 mb-1">
                  <span>Buying Intent Weight</span>
                  <span className="font-mono font-bold text-blue-600">
                    {Math.round(formData.weight_intent * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min="0.1"
                  max="0.9"
                  step="0.05"
                  value={formData.weight_intent}
                  onChange={(e) => {
                    const i = parseFloat(e.target.value);
                    setFormData({
                      ...formData,
                      weight_intent: i,
                      weight_fit: parseFloat((1 - i).toFixed(2)),
                    });
                  }}
                  className="w-full accent-blue-600"
                />
              </div>
            </div>
          </div>

          {/* Versions History */}
          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-6 space-y-4">
            <div className="flex items-center space-x-2">
              <History className="h-4 w-4 text-slate-500" />
              <h3 className="text-sm font-bold text-slate-900">Strategy Version History</h3>
            </div>
            <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
              {versions.length === 0 ? (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-500">
                  No saved ICP versions yet. Run the Company → ICP workflow or save a strategy.
                </div>
              ) : (
                versions.map((ver: any) => {
                  const isSelected = displayIcp?.id === ver.id;
                  const verStatus = ver.status || (ver.is_active ? 'APPROVED' : 'PENDING_APPROVAL');
                  return (
                    <button
                      key={ver.id}
                      type="button"
                      onClick={() => setSelectedVersionId(ver.id)}
                      className={`w-full text-left p-3 rounded-xl border text-xs flex items-center justify-between gap-2 transition-all ${
                        isSelected
                          ? 'bg-sky-50/80 border-sky-300 shadow-xs'
                          : 'bg-slate-50/60 border-slate-200 hover:bg-slate-100/70'
                      }`}
                    >
                      <div className="min-w-0">
                        <span className="font-bold text-slate-900 block truncate">
                          v{ver.version || 1} · {ver.name}
                        </span>
                        <span className="text-[10px] text-slate-500 block mt-0.5">
                          {ver.workflow_run_id
                            ? `Workflow ${ver.workflow_run_id}`
                            : 'Company Portfolio Onboarding'}
                        </span>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold shrink-0 ${
                          ver.is_active
                            ? 'bg-emerald-100 text-emerald-800'
                            : verStatus === 'PENDING_APPROVAL'
                              ? 'bg-amber-100 text-amber-800'
                              : verStatus === 'REJECTED'
                                ? 'bg-rose-100 text-rose-700'
                                : 'bg-slate-200 text-slate-700'
                        }`}
                      >
                        {ver.is_active
                          ? 'Active'
                          : verStatus === 'PENDING_APPROVAL'
                            ? 'Pending'
                            : verStatus === 'REJECTED'
                              ? 'Rejected'
                              : 'Saved'}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </form>
    </div>
  );
};
