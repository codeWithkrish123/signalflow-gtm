import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toGuildsProfileRun } from '../services/userCompanyProfiler.js';

test('My Company Guilds state preserves all four agent runs and the final response for persistence', () => {
  const result = toGuildsProfileRun({
    guildName: 'gtm-research-guild',
    status: 'partial',
    response: 'gtm-scout:\nFresh source-backed findings',
    error: 'buying-signal-tracker: model quota exceeded',
    agents: [
      {
        agentName: 'gtm-scout',
        agentId: 'agent-scout',
        runId: 'run-scout',
        status: 'completed',
        response: 'Fresh source-backed findings',
      },
      {
        agentName: 'firmographic-analyst',
        agentId: 'agent-firmographics',
        runId: 'run-firmographics',
        status: 'completed',
        response: 'Fresh technology findings',
      },
      {
        agentName: 'buying-signal-tracker',
        agentId: 'agent-signals',
        runId: 'run-signals',
        status: 'failed',
        error: 'model quota exceeded',
      },
      {
        agentName: 'dossier-architect',
        agentId: 'agent-dossier',
        runId: 'run-dossier',
        status: 'completed',
        response: 'Sourced dossier',
      },
    ],
  });

  assert.equal(result.status, 'PARTIAL');
  assert.equal(result.guildName, 'gtm-research-guild');
  assert.equal(result.agents.length, 4);
  assert.equal(result.agents[0]?.runId, 'run-scout');
  assert.equal(result.response, 'gtm-scout:\nFresh source-backed findings');
  assert.match(result.error || '', /quota exceeded/);
});
