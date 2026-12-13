'use client';

import React, { useState, useEffect } from 'react';
import {
  CheckCircle2,
  Loader2,
  Globe,
  Users,
  Newspaper,
  Flame,
  BrainCircuit,
  Terminal,
  ChevronDown,
  Sparkles,
  Clock,
} from 'lucide-react';
import { JobProgressUpdate } from '@signalflow/shared';

interface ProgressStepperProps {
  currentUpdate?: JobProgressUpdate;
  history: JobProgressUpdate[];
}

const STEPS = [
  { id: 1, label: 'GTM Scout', role: 'gtm-scout', icon: Globe, desc: 'MCP: get_company_profile' },
  { id: 2, label: 'Tech Analyst', role: 'firmographic-analyst', icon: Sparkles, desc: 'MCP: get_technology_observations' },
  { id: 3, label: 'Lead Finder', role: 'buying-signal-tracker', icon: Users, desc: 'MCP: search_decision_makers' },
  { id: 4, label: 'Signal Tracker', role: 'buying-signal-tracker', icon: Flame, desc: 'MCP: get_company_buying_signals' },
  { id: 5, label: 'Dossier Architect', role: 'dossier-architect', icon: BrainCircuit, desc: 'Deterministic Scoring' },
];

export const ProgressStepper: React.FC<ProgressStepperProps> = ({ currentUpdate, history }) => {
  const currentStepNum = currentUpdate?.stepNumber || 1;
  const isFinished = currentUpdate?.isFinished || false;
  const [elapsedSec, setElapsedSec] = useState(0);
  const [isLogOpen, setIsLogOpen] = useState(false);

  useEffect(() => {
    const timer = setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="w-full max-w-4xl mx-auto my-6 p-5 sm:p-6 rounded-3xl bg-white border border-sky-200/80 shadow-hero animate-fadeIn">
      {/* Live Agent Header (Claude / Gemini Thinking Style) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-5 border-b border-slate-100 gap-3">
        <div className="flex items-center space-x-3">
          <div className="relative flex h-4 w-4 items-center justify-center">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-sky-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-blue-600" />
          </div>
          <div>
            <div className="flex items-center space-x-2">
              <span className="text-xs font-bold uppercase tracking-wider text-sky-700">
                Agent Reasoning & Pipeline Streaming
              </span>
              <span className="px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 text-[10px] font-semibold">
                Live
              </span>
            </div>
            <h3 className="text-base sm:text-lg font-bold text-slate-900">
              Enriching {currentUpdate?.companyDomain || 'Target Account'}
            </h3>
          </div>
        </div>

        <div className="flex items-center space-x-3">
          <div className="flex items-center space-x-1.5 text-xs text-slate-500 bg-slate-50 px-2.5 py-1 rounded-lg border border-slate-200">
            <Clock className="h-3.5 w-3.5 text-slate-400" />
            <span className="font-mono">{elapsedSec}s elapsed</span>
          </div>

          <div className="flex items-center space-x-1.5 text-xs font-semibold text-sky-700 bg-sky-50 px-3 py-1 rounded-lg border border-sky-200">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-600" />
            <span>Step {currentStepNum} / 5</span>
          </div>
        </div>
      </div>

      {/* Visual 5-Stage Stepper Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-5 gap-2.5 my-5">
        {STEPS.map((step) => {
          const Icon = step.icon;
          const isDone = isFinished || currentStepNum > step.id;
          const isCurrent = !isFinished && currentStepNum === step.id;

          return (
            <div
              key={step.id}
              className={`flex sm:flex-col items-center p-3 rounded-2xl border transition-all text-left sm:text-center ${
                isDone
                  ? 'bg-emerald-50/50 border-emerald-200 text-slate-800 shadow-sm'
                  : isCurrent
                  ? 'bg-sky-50/80 border-sky-400 text-slate-900 shadow-card ring-2 ring-sky-200/50'
                  : 'bg-slate-50/60 border-slate-200/70 text-slate-400 opacity-70'
              }`}
            >
              <div className="mr-3 sm:mr-0 sm:mb-2 flex-shrink-0">
                {isDone ? (
                  <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                ) : isCurrent ? (
                  <Loader2 className="h-5 w-5 animate-spin text-blue-600" />
                ) : (
                  <Icon className="h-5 w-5 text-slate-400" />
                )}
              </div>
              <div className="min-w-0">
                <span className="text-xs font-bold block truncate">{step.label}</span>
                <span className="text-[10px] text-slate-500 hidden sm:block truncate mt-0.5">
                  {step.desc}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Active Streaming Message (Gemini / Claude Thinking Log) */}
      <div className="p-3.5 rounded-2xl bg-slate-900 border border-slate-800 font-mono text-xs text-sky-200 flex items-center justify-between shadow-inner">
        <div className="flex items-center space-x-2.5 overflow-hidden">
          <Terminal className="h-4 w-4 text-sky-400 flex-shrink-0" />
          <span className="text-slate-400 text-[11px] select-none">[stream]</span>
          <span className="truncate text-white font-medium">
            {currentUpdate?.message || 'Initiating autonomous reconnaissance pipeline...'}
          </span>
          <span className="inline-block w-1.5 h-3.5 bg-sky-400 animate-blink flex-shrink-0" />
        </div>

        <button
          onClick={() => setIsLogOpen(!isLogOpen)}
          className="flex items-center space-x-1 text-[11px] text-sky-300 hover:text-white px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 transition-colors flex-shrink-0 ml-2"
        >
          <span>Logs ({history.length})</span>
          <ChevronDown className={`h-3 w-3 transition-transform ${isLogOpen ? 'rotate-180' : ''}`} />
        </button>
      </div>

      {/* Collapsible History Log Drawer */}
      {isLogOpen && (
        <div className="mt-3 p-3 rounded-2xl bg-slate-950 border border-slate-800 font-mono text-[11px] space-y-1.5 max-h-48 overflow-y-auto">
          {history.map((h, i) => (
            <div key={i} className="flex items-start space-x-2 text-slate-300">
              <span className="text-slate-500 select-none">#{i + 1}</span>
              <span className="text-sky-400 font-semibold select-none">[Step {h.stepNumber}]</span>
              <span className="text-slate-200">{h.message}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
