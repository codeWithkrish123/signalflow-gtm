'use client';

import React, { useState, useEffect, useRef } from 'react';
import { X, Key, ShieldCheck, Check, Save, Bot, Network, Cpu, Lock, Trash2, AlertTriangle, Wrench } from 'lucide-react';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaveSuccess: () => void;
  byokStatus?: {
    apolloConfigured?: boolean;
    hunterConfigured?: boolean;
    tavilyConfigured?: boolean;
    serperConfigured?: boolean;
    firecrawlConfigured?: boolean;
    openrouterConfigured?: boolean;
    openaiConfigured?: boolean;
    geminiConfigured?: boolean;
    llmConfigured?: boolean;
    llmReady?: boolean;
    searchReady?: boolean;
    enrichmentReady?: boolean;
    executionReady?: boolean;
    missingCategories?: string[];
    missingDetails?: string[];
    llmProvider?: 'openrouter' | 'openai' | 'gemini';
    llmModel?: string;
    llmRuntimeMode?: string;
    directByokReady?: boolean;
    directByokActive?: boolean;
    byokStrictIsolation?: boolean;
    guildsIntegrationEnabled?: boolean;
    guildsOnline?: boolean;
    guildsReachable?: boolean;
    guildsGuildFound?: boolean;
    guildsConnectedProviders?: string[];
    guildsDefaultModel?: string | null;
    guildsMissingAgents?: string[];
  };
}

const DEFAULT_MODEL_BY_PROVIDER: Record<'openrouter' | 'openai' | 'gemini', string> = {
  openrouter: 'openai/gpt-4o-mini',
  openai: 'gpt-4o-mini',
  gemini: 'gemini-2.0-flash',
};

export const SettingsModal: React.FC<SettingsModalProps> = ({ isOpen, onClose, onSaveSuccess, byokStatus }) => {
  const [activeTab, setActiveTab] = useState<'byok' | 'guilds'>('byok');
  const [llmProvider, setLlmProvider] = useState<'openrouter' | 'openai' | 'gemini'>(
    byokStatus?.llmProvider || 'openrouter'
  );
  const [llmModel, setLlmModel] = useState(
    byokStatus?.llmModel || DEFAULT_MODEL_BY_PROVIDER.openrouter
  );
  const [llmKey, setLlmKey] = useState('');
  const [apolloKey, setApolloKey] = useState('');
  const [hunterKey, setHunterKey] = useState('');
  const [tavilyKey, setTavilyKey] = useState('');
  const [serperKey, setSerperKey] = useState('');
  const [firecrawlKey, setFirecrawlKey] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isClearingAll, setIsClearingAll] = useState(false);
  const [isProvisioning, setIsProvisioning] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const isDirectByokMode = Boolean(
    byokStatus?.directByokActive ||
      byokStatus?.llmRuntimeMode === 'direct_byok' ||
      byokStatus?.guildsIntegrationEnabled === false
  );
  const [saveSuccess, setSaveSuccess] = useState(false);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      setActiveTab('byok');
      setSaveError(null);
      setSaveNotice(null);
      setSaveSuccess(false);
      if (byokStatus?.llmProvider) {
        setLlmProvider(byokStatus.llmProvider);
      }
      if (byokStatus?.llmModel) {
        setLlmModel(byokStatus.llmModel);
      }
    }
    wasOpenRef.current = isOpen;
  }, [byokStatus?.llmProvider, byokStatus?.llmModel, isOpen]);

  if (!isOpen) return null;

  const isSelectedLlmSaved =
    (llmProvider === 'openrouter' && byokStatus?.openrouterConfigured) ||
    (llmProvider === 'openai' && byokStatus?.openaiConfigured) ||
    (llmProvider === 'gemini' && byokStatus?.geminiConfigured);

  const handleProviderChange = (nextProvider: 'openrouter' | 'openai' | 'gemini') => {
    setLlmProvider(nextProvider);
    setLlmModel(DEFAULT_MODEL_BY_PROVIDER[nextProvider]);
    setLlmKey('');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setSaveError(null);
    setSaveNotice(null);
    try {
      const payload: Record<string, any> = {
        llmProvider,
        llmModel: llmModel.trim() || DEFAULT_MODEL_BY_PROVIDER[llmProvider],
        apolloApiKey: apolloKey || undefined,
        hunterApiKey: hunterKey || undefined,
        tavilyApiKey: tavilyKey || undefined,
        serperApiKey: serperKey || undefined,
        firecrawlApiKey: firecrawlKey || undefined,
      };
      if (llmKey.trim()) {
        if (llmProvider === 'openrouter') payload.openrouterApiKey = llmKey.trim();
        else if (llmProvider === 'openai') payload.openaiApiKey = llmKey.trim();
        else if (llmProvider === 'gemini') payload.geminiApiKey = llmKey.trim();
      }

      const res = await fetch('/api/proxy/credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Failed to save encrypted keys');
      }

      setLlmKey('');
      setApolloKey('');
      setHunterKey('');
      setTavilyKey('');
      setSerperKey('');
      setFirecrawlKey('');
      if (data?.guildsSync?.warning) {
        setSaveSuccess(false);
        setSaveNotice(`Saved encrypted keys, but Guilds sync warning: ${data.guildsSync.warning}`);
        onSaveSuccess();
      } else {
        if (data?.guildsSync?.synced) {
          setSaveNotice(`Verified & synced directly with Guilds (model: ${data.guildsSync.model}; all 4 agents ready).`);
        }
        setSaveSuccess(true);
        onSaveSuccess();
        setTimeout(() => {
          setSaveSuccess(false);
          onClose();
        }, 1100);
      }
    } catch (err: any) {
      console.error('Failed to save BYOK keys:', err);
      setSaveError(err.message || 'Could not save credentials');
    } finally {
      setIsSaving(false);
    }
  };

  const handleClearAllKeys = async () => {
    setIsClearingAll(true);
    setSaveError(null);
    setSaveNotice(null);
    try {
      const res = await fetch('/api/proxy/credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clearAll: true }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to clear workspace keys');
      }
      setLlmKey('');
      setApolloKey('');
      setHunterKey('');
      setTavilyKey('');
      setSerperKey('');
      setFirecrawlKey('');
      setSaveNotice('All workspace BYOK keys cleared (reset to 0/6). All agent runs are now gated.');
      onSaveSuccess();
    } catch (err: any) {
      setSaveError(err.message || 'Could not clear keys');
    } finally {
      setIsClearingAll(false);
    }
  };

  const handleProvisionGuildsFromModal = async () => {
    setIsProvisioning(true);
    setSaveError(null);
    setSaveNotice(null);
    try {
      const res = await fetch('/api/proxy/agents/provision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: llmModel.trim() || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        if (res.status === 412 && data?.code === 'BYOK_CONFIGURATION_REQUIRED') {
          setActiveTab('byok');
          throw new Error(data.error || 'Add and save your AI API key before provisioning Guilds.');
        }
        throw new Error(data.error || `Guilds provision failed (HTTP ${res.status})`);
      }
      setSaveNotice(
        `Guilds provisioned (${data.readiness?.guildName || 'gtm-research-guild'} · model: ${data.model || data.readiness?.defaultModel || 'ready'}; 4/4 agents ready).`
      );
      onSaveSuccess();
    } catch (err: any) {
      setSaveError(err.message || 'Could not sync & provision Guilds team');
    } finally {
      setIsProvisioning(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm animate-fadeIn">
      <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-3xl bg-white border border-slate-200/90 shadow-2xl p-6 relative">
        <button
          onClick={onClose}
          className="absolute top-5 right-5 p-1.5 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
        >
          <X className="h-5 w-5" />
        </button>

        {/* Modal Tabs */}
        <div className="flex items-center space-x-2 border-b border-slate-100 pb-3 mb-4">
          <button
            type="button"
            onClick={() => setActiveTab('byok')}
            className={`flex items-center space-x-2 px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all ${
              activeTab === 'byok'
                ? 'bg-amber-50 text-amber-900 border border-amber-200'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Key className="h-3.5 w-3.5 text-amber-600" />
            <span>BYOK Provider Keys</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('guilds')}
            className={`flex items-center space-x-2 px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all ${
              activeTab === 'guilds'
                ? 'bg-indigo-50 text-indigo-900 border border-indigo-200'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Bot className="h-3.5 w-3.5 text-indigo-600" />
            <span>{isDirectByokMode ? 'Execution Runtime' : 'Guilds.run Multi-Agent MCP'}</span>
            <span
              className={`px-1.5 py-0.2 rounded text-[9px] font-bold ${
                byokStatus?.guildsOnline
                  ? 'bg-emerald-100 text-emerald-700'
                  : isDirectByokMode
                    ? 'bg-sky-100 text-sky-700'
                    : byokStatus?.guildsReachable
                      ? 'bg-amber-100 text-amber-700'
                      : 'bg-slate-200 text-slate-600'
              }`}
            >
              {byokStatus?.guildsOnline
                ? 'Active'
                : isDirectByokMode
                  ? 'Direct BYOK'
                  : byokStatus?.guildsReachable
                    ? 'Setup Needed'
                    : 'Offline'}
            </span>
          </button>
        </div>

        {activeTab === 'guilds' ? (
          <div className="space-y-4 text-xs">
            <div className="p-3.5 rounded-2xl bg-indigo-50/60 border border-indigo-100 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-indigo-950 flex items-center gap-1.5">
                  <Network className="h-4 w-4 text-indigo-600" />
                  {isDirectByokMode ? 'Direct BYOK Multi-Agent Runtime' : 'Model Context Protocol (MCP) Server'}
                </span>
                {byokStatus?.guildsOnline ? (
                  <span className="inline-flex items-center text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 mr-1 animate-pulse" />
                    Online
                  </span>
                ) : isDirectByokMode ? (
                  <span className="inline-flex items-center text-[10px] font-semibold text-sky-700 bg-sky-50 px-2 py-0.5 rounded-full border border-sky-200">
                    <span className="h-1.5 w-1.5 rounded-full bg-sky-500 mr-1" />
                    Isolated Cloud Mode
                  </span>
                ) : byokStatus?.guildsReachable ? (
                  <span className="inline-flex items-center text-[10px] font-semibold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200">
                    Guild Not Provisioned
                  </span>
                ) : (
                  <span className="inline-flex items-center text-[10px] font-semibold text-slate-600 bg-slate-100 px-2 py-0.5 rounded-full border border-slate-200">
                    Offline / Unchecked
                  </span>
                )}
              </div>
              <p className="text-slate-600 leading-relaxed text-[11px]">
                {isDirectByokMode
                  ? 'In Direct BYOK Cloud Mode, SignalFlow executes all 4 specialized agents (GTM Scout, Firmographic Analyst, Buying-Signal Tracker, Dossier Architect) using your workspace’s encrypted AI key directly—no shared local Guilds container required.'
                  : 'Exposes 13 authorized GTM tools via official Model Context Protocol SSE transport. Connect your external Guilds.run agent team to automate deep company research without duplicating backend infrastructure.'}
              </p>
            </div>

            <div className="space-y-3">
              {!isDirectByokMode && (
                <>
                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">
                      MCP SSE Transport Endpoint
                    </label>
                    <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-800 select-all flex items-center justify-between">
                      <span>http://localhost:4001/mcp/sse</span>
                      <span className="text-[10px] text-indigo-600 font-sans font-semibold">GET (SSE)</span>
                    </div>
                  </div>

                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">
                      MCP POST Messages Endpoint
                    </label>
                    <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-800 select-all flex items-center justify-between">
                      <span>http://localhost:4001/mcp/messages</span>
                      <span className="text-[10px] text-indigo-600 font-sans font-semibold">POST</span>
                    </div>
                  </div>
                </>
              )}

              <div>
                <label className="font-semibold text-slate-700 block mb-1">
                  Loaded Specialized Agent Guild Recipe
                </label>
                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-800 select-all">
                  guilds/gtm-research-guild.json
                </div>
                <p className="mt-1 text-[10px] text-slate-500">
                  Includes 4 specialized agents: GTM Scout, Company Intelligence Researcher, Decision-Maker Finder, and Evidence Reviewer.
                </p>
              </div>

              <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-800">Current Guilds Provision Status:</span>
                  <span className="font-mono text-[10px] text-indigo-700">
                    {byokStatus?.guildsDefaultModel || 'No default model set'}
                  </span>
                </div>
                <p>
                  • Providers Connected:{' '}
                  <strong>
                    {byokStatus?.guildsConnectedProviders?.length
                      ? byokStatus.guildsConnectedProviders.join(', ')
                      : 'None'}
                  </strong>
                  {byokStatus?.guildsMissingAgents?.length
                    ? ` · Missing: ${byokStatus.guildsMissingAgents.join(', ')}`
                    : ' · All 4 agents mapped'}
                </p>
                <p>• <strong>4 specialized agents</strong> per guild (<code className="font-mono text-indigo-700">gtm-scout</code>, <code className="font-mono text-indigo-700">firmographic-analyst</code>, <code className="font-mono text-indigo-700">buying-signal-tracker</code>, <code className="font-mono text-indigo-700">dossier-architect</code>).</p>
                <p>• <strong>1 concurrent run per agent ID</strong> (SignalFlow sequences target companies cleanly so Guilds never hits <code className="font-mono">HTTP 409</code>).</p>
              </div>

              {saveNotice && (
                <div className="p-2.5 rounded-xl bg-sky-50 border border-sky-200 text-sky-900 text-[11px] font-medium">
                  {saveNotice}
                </div>
              )}

              {saveError && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-[11px] font-medium">
                  {saveError}
                </div>
              )}
            </div>

            <div className="pt-2 flex items-center justify-between gap-2">
              {!isDirectByokMode ? (
                <button
                  type="button"
                  onClick={handleProvisionGuildsFromModal}
                  disabled={isProvisioning}
                  className="flex items-center space-x-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold transition-colors disabled:opacity-50"
                >
                  <Wrench className={`h-3.5 w-3.5 ${isProvisioning ? 'animate-spin' : ''}`} />
                  <span>{isProvisioning ? 'Syncing & Provisioning...' : 'Sync & Provision 4 Guilds Agents'}</span>
                </button>
              ) : (
                <span className="text-[11px] font-medium text-sky-800 bg-sky-50 border border-sky-200 px-3 py-1.5 rounded-xl">
                  Direct BYOK Active — No separate Guilds provisioning needed
                </span>
              )}
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSave} className="space-y-4 text-xs">
            {/* Execution Gate Readiness Checklist */}
            <div
              className={`p-3 rounded-2xl border space-y-2 ${
                byokStatus?.executionReady
                  ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                  : 'bg-amber-50/80 border-amber-200 text-amber-950'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold flex items-center gap-1.5">
                  {byokStatus?.executionReady ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                  )}
                  <span>
                    {byokStatus?.executionReady
                      ? isDirectByokMode
                        ? 'All Required BYOK Keys Ready (Direct BYOK AI)'
                        : 'All Required BYOK Keys Ready (Guilds Synced)'
                      : 'Execution Gated Until Required Keys Are Set'}
                  </span>
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5 text-[10px] font-semibold">
                <div className={`px-2 py-1 rounded-lg border text-center ${byokStatus?.llmReady ? 'bg-emerald-100/70 border-emerald-200 text-emerald-800' : 'bg-white border-amber-200 text-amber-800'}`}>
                  1. {isDirectByokMode ? 'Direct AI' : 'AI + Guilds'}: {byokStatus?.llmReady ? 'Ready' : 'Missing'}
                </div>
                <div className={`px-2 py-1 rounded-lg border text-center ${byokStatus?.searchReady ? 'bg-emerald-100/70 border-emerald-200 text-emerald-800' : 'bg-white border-amber-200 text-amber-800'}`}>
                  2. Search: {byokStatus?.searchReady ? 'Ready' : 'Missing'}
                </div>
                <div className={`px-2 py-1 rounded-lg border text-center ${byokStatus?.enrichmentReady ? 'bg-emerald-100/70 border-emerald-200 text-emerald-800' : 'bg-white border-amber-200 text-amber-800'}`}>
                  3. Enrich: {byokStatus?.enrichmentReady ? 'Ready' : 'Missing'}
                </div>
              </div>
              <p className="text-[10px] leading-relaxed opacity-90">
                {isDirectByokMode ? (
                  <>
                    Requires <strong>AI Key</strong> (OpenRouter, OpenAI, or Gemini) + <strong>Tavily or Serper</strong> + <strong>Apollo or Hunter</strong>.
                  </>
                ) : (
                  <>
                    Requires <strong>AI Key</strong> (synced directly into Guilds Port 8080 for all 4 agents) + <strong>Tavily or Serper</strong> + <strong>Apollo or Hunter</strong>.
                  </>
                )}
              </p>
            </div>

            {/* Personal LLM Key (Synced Directly to Guilds) */}
            <div className="p-3.5 rounded-2xl bg-indigo-50/70 border border-indigo-200/80 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 font-bold text-indigo-950">
                  <Cpu className="h-4 w-4 text-indigo-600" />
                  <span>AI Brain (Personal LLM Key)</span>
                </div>
                {byokStatus?.llmConfigured ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 text-[10px] font-bold">
                    <Lock className="h-2.5 w-2.5" /> Saved (Encrypted)
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200 text-[10px] font-semibold">
                    Required for Direct BYOK
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Provider</label>
                  <select
                    value={llmProvider}
                    onChange={(e) => handleProviderChange(e.target.value as any)}
                    className="w-full bg-white border border-slate-200 rounded-xl px-2.5 py-2 text-slate-900 font-medium focus:outline-none focus:border-indigo-500"
                  >
                    <option value="openrouter">OpenRouter (Recommended)</option>
                    <option value="gemini">Google Gemini</option>
                    <option value="openai">OpenAI</option>
                  </select>
                </div>
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">Model</label>
                  <input
                    type="text"
                    value={llmModel}
                    onChange={(e) => setLlmModel(e.target.value)}
                    placeholder={DEFAULT_MODEL_BY_PROVIDER[llmProvider]}
                    className="w-full bg-white border border-slate-200 rounded-xl px-2.5 py-2 text-slate-900 font-mono text-[11px] focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-semibold text-slate-700">
                    {llmProvider === 'openrouter'
                      ? 'OpenRouter API Key'
                      : llmProvider === 'gemini'
                        ? 'Google Gemini API Key'
                        : 'OpenAI API Key'}
                  </label>
                  <span className="text-[10px] text-indigo-700">
                    {isSelectedLlmSaved ? 'Leave blank to keep existing key' : 'Used exclusively by your workspace'}
                  </span>
                </div>
                <input
                  type="password"
                  value={llmKey}
                  onChange={(e) => setLlmKey(e.target.value)}
                  placeholder={isSelectedLlmSaved ? '•••••••• (already encrypted in DB)' : `Paste your ${llmProvider} API key...`}
                  className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-mono focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>

            <div>
            <div className="flex items-center justify-between mb-1">
              <div className="flex items-center gap-1.5">
                <label className="font-semibold text-slate-700">Apollo.io API Key</label>
                {byokStatus?.apolloConfigured && (
                  <span className="px-1.5 py-0.2 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[9px] font-bold">Saved</span>
                )}
              </div>
              <span className="text-[10px] text-slate-400">Free org enrich (people search needs paid)</span>
            </div>
            <input
              type="password"
              value={apolloKey}
              onChange={(e) => setApolloKey(e.target.value)}
              placeholder={byokStatus?.apolloConfigured ? '•••••••• (saved — leave blank to keep)' : 'Paste Apollo API key...'}
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-mono focus:outline-none focus:border-sky-500 focus:bg-white transition-colors"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <div className="flex items-center gap-1.5">
                <label className="font-semibold text-slate-700">Hunter.io API Key</label>
                {byokStatus?.hunterConfigured && (
                  <span className="px-1.5 py-0.2 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[9px] font-bold">Saved</span>
                )}
              </div>
              <span className="text-[10px] text-slate-400">Free: 25-50 requests/mo</span>
            </div>
            <input
              type="password"
              value={hunterKey}
              onChange={(e) => setHunterKey(e.target.value)}
              placeholder={byokStatus?.hunterConfigured ? '•••••••• (saved — leave blank to keep)' : 'Paste Hunter API key...'}
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-mono focus:outline-none focus:border-sky-500 focus:bg-white transition-colors"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <div className="flex items-center gap-1.5">
                <label className="font-semibold text-slate-700">Tavily Search API Key</label>
                {byokStatus?.tavilyConfigured && (
                  <span className="px-1.5 py-0.2 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[9px] font-bold">Saved</span>
                )}
              </div>
              <span className="text-[10px] text-slate-400">Free: 1,000 requests/mo (no card)</span>
            </div>
            <input
              type="password"
              value={tavilyKey}
              onChange={(e) => setTavilyKey(e.target.value)}
              placeholder={byokStatus?.tavilyConfigured ? '•••••••• (saved — leave blank to keep)' : 'Paste Tavily API key...'}
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-mono focus:outline-none focus:border-sky-500 focus:bg-white transition-colors"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <div className="flex items-center gap-1.5">
                <label className="font-semibold text-slate-700">Firecrawl API Key</label>
                {byokStatus?.firecrawlConfigured && (
                  <span className="px-1.5 py-0.2 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[9px] font-bold">Saved</span>
                )}
              </div>
              <span className="text-[10px] text-slate-400">Free: 500-1,000 credits (no card)</span>
            </div>
            <input
              type="password"
              value={firecrawlKey}
              onChange={(e) => setFirecrawlKey(e.target.value)}
              placeholder={byokStatus?.firecrawlConfigured ? '•••••••• (saved — leave blank to keep)' : 'Paste Firecrawl API key...'}
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-mono focus:outline-none focus:border-sky-500 focus:bg-white transition-colors"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <div className="flex items-center gap-1.5">
                <label className="font-semibold text-slate-700">Serper.dev API Key (Optional)</label>
                {byokStatus?.serperConfigured && (
                  <span className="px-1.5 py-0.2 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[9px] font-bold">Saved</span>
                )}
              </div>
              <span className="text-[10px] text-slate-400">Google Search &amp; News</span>
            </div>
            <input
              type="password"
              value={serperKey}
              onChange={(e) => setSerperKey(e.target.value)}
              placeholder={byokStatus?.serperConfigured ? '•••••••• (saved — leave blank to keep)' : 'Paste Serper API key...'}
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-900 font-mono focus:outline-none focus:border-sky-500 focus:bg-white transition-colors"
            />
          </div>

          {saveNotice && (
            <div className="p-2.5 rounded-xl bg-sky-50 border border-sky-200 text-sky-900 text-[11px] font-medium">
              {saveNotice}
            </div>
          )}

          {saveError && (
            <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-[11px] font-medium">
              {saveError}
            </div>
          )}

          <div className="p-3 rounded-2xl bg-sky-50/70 border border-sky-100 flex items-start space-x-2.5 text-[11px] text-sky-800">
            <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
            <span>
              {isDirectByokMode
                ? 'Saving your LLM key verifies it directly with your AI provider, encrypts it with AES-256-GCM in PostgreSQL, and activates all 4 workspace agents. Without required keys, SignalFlow executes nothing.'
                : 'Saving your LLM key verifies it directly with Guilds.run (`localhost:8080`), sets the default model, and provisions all 4 agents automatically. Without required keys, SignalFlow executes nothing.'}
            </span>
          </div>

          <div className="pt-2 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleClearAllKeys}
              disabled={isClearingAll || isSaving}
              className="flex items-center space-x-1.5 px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-semibold transition-colors disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{isClearingAll ? 'Clearing...' : 'Clear All Keys (0/6)'}</span>
            </button>

            <div className="flex items-center space-x-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSaving || isClearingAll}
                className="flex items-center space-x-1.5 px-5 py-2 rounded-xl bg-gradient-to-r from-blue-600 to-sky-600 hover:from-blue-700 hover:to-sky-700 text-white font-semibold shadow-md shadow-blue-500/20 transition-all disabled:opacity-50"
              >
                {saveSuccess ? (
                  <>
                    <Check className="h-4 w-4 text-white" />
                    <span>Saved &amp; Synced!</span>
                  </>
                ) : (
                  <>
                    <Save className="h-4 w-4" />
                    <span>{isSaving ? 'Verifying & Syncing...' : 'Save & Sync Keys'}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
        )}
      </div>
    </div>
  );
};
