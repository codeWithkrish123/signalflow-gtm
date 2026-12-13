'use client';

import React from 'react';
import { ShieldCheck, Key, Layers, Sparkles, Building2, Target, Search, Database, Bot, LogIn, LogOut, User } from 'lucide-react';
import type { AuthUserInfo } from './AuthModal';

export type GtmNavigationTab = 'agent-health' | 'my-company' | 'icp-strategy' | 'discovery' | 'accounts' | 'agent-workspace';

interface NavbarProps {
  activeTab: GtmNavigationTab;
  onSelectTab: (tab: GtmNavigationTab) => void;
  onOpenSettings: () => void;
  onOpenAuth?: () => void;
  onLogout?: () => void;
  authUser?: AuthUserInfo | null;
  byokStatus?: {
    apolloConfigured: boolean;
    hunterConfigured: boolean;
    tavilyConfigured: boolean;
    serperConfigured?: boolean;
    firecrawlConfigured: boolean;
    llmConfigured?: boolean;
    llmReady?: boolean;
    searchReady?: boolean;
    enrichmentReady?: boolean;
    executionReady?: boolean;
    directByokReady?: boolean;
    directByokActive?: boolean;
    llmRuntimeMode?: string;
    guildsIntegrationEnabled?: boolean;
    guildsOnline?: boolean;
    guildsReachable?: boolean;
  };
}

export const Navbar: React.FC<NavbarProps> = ({
  activeTab,
  onSelectTab,
  onOpenSettings,
  onOpenAuth,
  onLogout,
  authUser,
  byokStatus,
}) => {
  const activeCount = [
    byokStatus?.llmConfigured,
    byokStatus?.apolloConfigured,
    byokStatus?.hunterConfigured,
    byokStatus?.tavilyConfigured,
    byokStatus?.serperConfigured,
    byokStatus?.firecrawlConfigured,
  ].filter(Boolean).length;

  const guildsActive = Boolean(
    byokStatus?.guildsOnline ??
      byokStatus?.directByokReady ??
      (byokStatus?.guildsIntegrationEnabled && byokStatus?.guildsReachable)
  );

  return (
    <header className="sticky top-0 z-40 w-full border-b border-slate-200/80 bg-white/90 backdrop-blur-md transition-all shadow-xs">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
        {/* Brand */}
        <div className="flex items-center space-x-3 cursor-pointer" onClick={() => onSelectTab('discovery')}>
          <div className="h-9 w-9 rounded-xl bg-gradient-to-tr from-blue-600 to-sky-500 flex items-center justify-center shadow-md shadow-blue-500/20 text-white">
            <Layers className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center space-x-2">
              <span className="text-lg font-bold tracking-tight text-slate-900">SignalFlow</span>
              <span className="px-2 py-0.5 text-[10px] font-semibold bg-sky-50 text-sky-700 rounded-full border border-sky-200">
                GTM 2.0
              </span>
            </div>
            <p className="text-[11px] text-slate-500">Autonomous B2B Lead Discovery & Intent Engine</p>
          </div>
        </div>

        {/* Navigation Tabs */}
        <nav className="hidden md:flex items-center space-x-1 p-1 bg-slate-100/90 rounded-2xl border border-slate-200/80">
          <button
            onClick={() => onSelectTab('agent-health')}
            className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${activeTab === 'agent-health'
                ? 'bg-white text-indigo-600 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
              }`}
          >
            <Bot className="h-3.5 w-3.5 text-indigo-600" />
            <span>Agent Health</span>
          </button>

          <button
            onClick={() => onSelectTab('my-company')}
            className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${activeTab === 'my-company'
                ? 'bg-white text-blue-600 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
              }`}
          >
            <Building2 className="h-3.5 w-3.5" />
            <span>My Company</span>
          </button>

          <button
            onClick={() => onSelectTab('icp-strategy')}
            className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${activeTab === 'icp-strategy'
                ? 'bg-white text-blue-600 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
              }`}
          >
            <Target className="h-3.5 w-3.5" />
            <span>ICP Strategy</span>
          </button>

          <button
            onClick={() => onSelectTab('discovery')}
            className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${activeTab === 'discovery'
                ? 'bg-white text-blue-600 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
              }`}
          >
            <Search className="h-3.5 w-3.5" />
            <span>Lead Discovery</span>
          </button>

          <button
            onClick={() => onSelectTab('accounts')}
            className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${activeTab === 'accounts'
                ? 'bg-white text-blue-600 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
              }`}
          >
            <Database className="h-3.5 w-3.5" />
            <span>Target Pipeline</span>
          </button>

          {/* Agent Workspace (Guilds.run Integration) */}
          <button
            onClick={() => onSelectTab('agent-workspace')}
            className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all relative ${activeTab === 'agent-workspace'
                ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-xs'
                : 'text-slate-700 hover:text-indigo-600'
              }`}
            title={
              byokStatus?.directByokActive || byokStatus?.guildsIntegrationEnabled === false
                ? 'Multi-Agent Execution Workspace (Direct BYOK AI)'
                : 'Multi-Agent Execution Workspace powered by Guilds.run'
            }
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Agent Workspace</span>
            <span className={`inline-block w-2 h-2 rounded-full ${guildsActive ? 'bg-emerald-400 animate-pulse' : 'bg-slate-400'}`} />
          </button>
        </nav>

        {/* Controls */}
        <div className="flex items-center space-x-2">
          <button
            onClick={onOpenSettings}
            className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-xl border text-xs font-medium shadow-xs transition-all ${
              byokStatus?.executionReady
                ? 'bg-emerald-50/70 hover:bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-amber-50 hover:bg-amber-100/80 border-amber-300 text-amber-900'
            }`}
            title={
              byokStatus?.directByokActive || byokStatus?.guildsIntegrationEnabled === false
                ? 'Configure Bring Your Own Keys (Direct BYOK AI)'
                : 'Configure Bring Your Own Keys (Synced to Guilds)'
            }
          >
            <Key className={`h-3.5 w-3.5 ${byokStatus?.executionReady ? 'text-emerald-600' : 'text-amber-600'}`} />
            <span className="hidden sm:inline">
              {byokStatus?.executionReady ? 'BYOK Ready' : 'Setup BYOK'}
            </span>
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold ${
                byokStatus?.executionReady
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-amber-200/80 text-amber-900'
              }`}
            >
              {activeCount}/6
            </span>
          </button>

          {authUser ? (
            <div className="flex items-center space-x-1.5 pl-2.5 pr-1.5 py-1 rounded-xl bg-slate-100 border border-slate-200 text-xs">
              <User className="h-3.5 w-3.5 text-indigo-600" />
              <span className="hidden lg:inline font-semibold text-slate-800 max-w-[110px] truncate">
                {authUser.displayName}
              </span>
              {onLogout && (
                <button
                  type="button"
                  onClick={onLogout}
                  className="p-1 rounded-lg hover:bg-white text-slate-500 hover:text-rose-600 transition-colors"
                  title="Sign out"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ) : (
            onOpenAuth && (
              <button
                type="button"
                onClick={onOpenAuth}
                className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold shadow-xs transition-all"
              >
                <LogIn className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Workspace Sign In</span>
              </button>
            )
          )}
        </div>
      </div>

      {/* Mobile Sub-Navigation Bar */}
      <div className="md:hidden flex items-center justify-around border-t border-slate-200/60 bg-white px-2 py-1.5 text-xs overflow-x-auto">
        <button
          onClick={() => onSelectTab('my-company')}
          className={`flex items-center space-x-1 px-2 py-1 rounded-lg font-semibold ${activeTab === 'my-company' ? 'text-blue-600 bg-blue-50' : 'text-slate-600'
            }`}
        >
          <Building2 className="h-3.5 w-3.5" />
          <span>Company</span>
        </button>
        <button
          onClick={() => onSelectTab('icp-strategy')}
          className={`flex items-center space-x-1 px-2 py-1 rounded-lg font-semibold ${activeTab === 'icp-strategy' ? 'text-blue-600 bg-blue-50' : 'text-slate-600'
            }`}
        >
          <Target className="h-3.5 w-3.5" />
          <span>ICP</span>
        </button>
        <button
          onClick={() => onSelectTab('discovery')}
          className={`flex items-center space-x-1 px-2 py-1 rounded-lg font-semibold ${activeTab === 'discovery' ? 'text-blue-600 bg-blue-50' : 'text-slate-600'
            }`}
        >
          <Search className="h-3.5 w-3.5" />
          <span>Search</span>
        </button>
        <button
          onClick={() => onSelectTab('accounts')}
          className={`flex items-center space-x-1 px-2 py-1 rounded-lg font-semibold ${activeTab === 'accounts' ? 'text-blue-600 bg-blue-50' : 'text-slate-600'
            }`}
        >
          <Database className="h-3.5 w-3.5" />
          <span>Pipeline</span>
        </button>
        <button
          onClick={() => onSelectTab('agent-workspace')}
          className={`flex items-center space-x-1 px-2 py-1 rounded-lg font-semibold ${activeTab === 'agent-workspace' ? 'text-indigo-600 bg-indigo-50' : 'text-slate-600'
            }`}
        >
          <Bot className="h-3.5 w-3.5" />
          <span>Agents</span>
        </button>
      </div>
    </header>
  );
};
