import { NextRequest, NextResponse } from 'next/server';
import { resolveBackendUrl } from '@/lib/backendUrl';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, { params }: { params: { path: string[] } }) {
  return handleProxy(req, params.path, 'GET');
}

export async function POST(req: NextRequest, { params }: { params: { path: string[] } }) {
  return handleProxy(req, params.path, 'POST');
}

export async function PUT(req: NextRequest, { params }: { params: { path: string[] } }) {
  return handleProxy(req, params.path, 'PUT');
}

export async function DELETE(req: NextRequest, { params }: { params: { path: string[] } }) {
  return handleProxy(req, params.path, 'DELETE');
}

async function handleProxy(req: NextRequest, pathSegments: string[], method: string) {
  const BACKEND_URL = resolveBackendUrl();
  const relPath = pathSegments.join('/');
  const searchParams = req.nextUrl.searchParams.toString();
  const targetUrl = `${BACKEND_URL}/v1/${relPath}${searchParams ? `?${searchParams}` : ''}`;

  try {
    const isSseStream = relPath.includes('/stream');
    const headers = new Headers();
    headers.set('Accept', isSseStream ? 'text/event-stream' : 'application/json');

    const incomingCookie = req.headers.get('cookie');
    if (incomingCookie) headers.set('cookie', incomingCookie);
    const incomingAuth = req.headers.get('authorization');
    if (incomingAuth) headers.set('authorization', incomingAuth);

    // Forward client IP across Cloudflare Workers -> backend for accurate rate limiting
    const cfIp = req.headers.get('cf-connecting-ip');
    const xff = req.headers.get('x-forwarded-for');
    const xRealIp = req.headers.get('x-real-ip');
    const resolvedIp = cfIp || xff?.split(',')[0]?.trim() || xRealIp;
    if (resolvedIp) {
      headers.set('x-forwarded-for', resolvedIp);
      headers.set('x-real-ip', resolvedIp);
    }

    let bodyContent: string | undefined;
    if (method !== 'GET' && method !== 'HEAD') {
      try {
        bodyContent = await req.text();
        if (bodyContent) {
          headers.set('Content-Type', 'application/json');
        }
      } catch {
        // optional body
      }
    }

    const res = await fetch(targetUrl, {
      method,
      headers,
      body: bodyContent,
      cache: 'no-store',
    });

    if (isSseStream && res.body) {
      const { readable, writable } = new TransformStream();
      res.body.pipeTo(writable).catch(() => {
        // Client aborted or stream ended cleanly
      });

      return new NextResponse(readable, {
        headers: {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        },
      });
    }

    const isNullBodyStatus = res.status === 204 || res.status === 205 || res.status === 304;
    const outHeaders = new Headers({
      'Content-Type': res.headers.get('content-type') || 'application/json',
    });

    const contentDisposition = res.headers.get('content-disposition');
    if (contentDisposition) {
      outHeaders.set('Content-Disposition', contentDisposition);
    }

    // Forward all session cookie headers transparently so BFF sets cookies on frontend origin
    const getSetCookie = (res.headers as any).getSetCookie;
    const setCookies: string[] =
      typeof getSetCookie === 'function' ? getSetCookie.call(res.headers) : [];
    if (setCookies.length > 0) {
      for (const cookieVal of setCookies) {
        outHeaders.append('Set-Cookie', cookieVal);
      }
    } else {
      const singleSetCookie = res.headers.get('set-cookie');
      if (singleSetCookie) {
        outHeaders.set('Set-Cookie', singleSetCookie);
      }
    }

    if (isNullBodyStatus) {
      return new NextResponse(null, {
        status: res.status,
        headers: outHeaders,
      });
    }

    const responseBody = res.body ?? (await res.text());
    return new NextResponse(responseBody, {
      status: res.status,
      headers: outHeaders,
    });
  } catch (err) {
    console.error(
      JSON.stringify({
        event: 'bff_proxy_error',
        method,
        targetUrl,
        error: (err as Error).message,
      })
    );
    return NextResponse.json(
      { error: 'Backend unreachable or proxy failure', details: (err as Error).message },
      { status: 502 }
    );
  }
}
