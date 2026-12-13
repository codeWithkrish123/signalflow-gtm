import { NextRequest, NextResponse } from 'next/server';
import { resolveBackendUrl } from '@/lib/backendUrl';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const backendUrl = resolveBackendUrl();
  try {
    const headers = new Headers();
    const cookie = req.headers.get('cookie');
    if (cookie) headers.set('cookie', cookie);

    const res = await fetch(`${backendUrl}/v1/agents/guilds-readiness`, {
      headers,
      signal: AbortSignal.timeout(2500),
      cache: 'no-store',
    }).catch(() => null);

    if (res && res.ok) {
      const data = await res.json();
      const guildsOnline = Boolean(
        data.reachable &&
          (data.connectedModelProviders?.length || 0) > 0 &&
          data.guildFound &&
          (!data.missingAgents || data.missingAgents.length === 0)
      );
      const online = Boolean(data.canExecuteLlm);
      return NextResponse.json({
        online,
        guildsOnline,
        directByokActive: Boolean(data.directByokActive),
        llmRuntimeMode: data.llmRuntimeMode || 'auto',
        status: online ? 'ok' : 'unavailable',
      });
    }

    return NextResponse.json({ online: false, status: 'unavailable' });
  } catch {
    return NextResponse.json({ online: false, status: 'offline' });
  }
}
