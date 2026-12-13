import crypto from 'node:crypto';
import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { createGtmMcpServer, executeGtmToolCall, GTM_MCP_TOOLS } from '../services/gtmMcpServer.js';
import { parseWorkspaceId } from '../utils/validation.js';

function tokensEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

const LOOPBACK_IPS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

// Map of active SSE transports by sessionId
const activeTransports = new Map<string, SSEServerTransport>();

export async function registerMcpRoutes(fastify: FastifyInstance) {
  // Authentication middleware for MCP routes
  const verifyMcpAuth = (req: FastifyRequest, reply: FastifyReply): boolean => {
    const requiredToken = process.env.GUILDS_MCP_AUTH_TOKEN?.trim();
    if (!requiredToken) {
      if (process.env.NODE_ENV === 'production') {
        reply.status(503).send({
          error: 'MCP authentication misconfigured',
          message: 'GUILDS_MCP_AUTH_TOKEN must be configured in production.',
        });
        return false;
      }
      // Without a configured token in non-production, allow direct loopback socket connections only
      if (LOOPBACK_IPS.has(req.ip)) {
        return true;
      }
      reply.status(401).send({
        error: 'Unauthorized MCP access',
        message: 'Set GUILDS_MCP_AUTH_TOKEN to connect from non-loopback addresses.',
      });
      return false;
    }

    const authHeader = req.headers.authorization;
    const queryToken = typeof (req.query as any)?.token === 'string' ? (req.query as any).token : undefined;

    const providedToken = authHeader?.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : queryToken?.trim();

    if (providedToken && tokensEqual(providedToken, requiredToken)) {
      return true;
    }

    reply.status(401).send({
      error: 'Unauthorized MCP access',
      message: 'Invalid or missing Bearer token in Authorization header or token query parameter.',
    });
    return false;
  };

  // Direct JSON-RPC 2.0 Handler for Guilds and Streamable HTTP clients
  const handleJsonRpc = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!verifyMcpAuth(req, reply)) return;

    const body = req.body as any;
    if (!body || typeof body !== 'object') {
      return reply.status(400).send({
        jsonrpc: '2.0',
        error: { code: -32700, message: 'Parse error: Request body must be a JSON object' },
        id: null,
      });
    }

    const { id, method, params } = body;
    reply.header('mcp-session-id', 'gtm-session-1');

    // Notifications (no id)
    if (id === undefined || id === null) {
      return reply.status(204).send();
    }

    // 1. initialize
    if (method === 'initialize') {
      return reply.send({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: params?.protocolVersion || '2024-11-05',
          capabilities: {
            tools: {
              listChanged: false,
            },
          },
          serverInfo: {
            name: 'SignalFlow GTM Platform',
            version: '1.0.0',
          },
          instructions:
            'SignalFlow GTM autonomous research, intelligence, DNS/HTTP tech fingerprinting, and buying signals.',
        },
      });
    }

    // 2. ping
    if (method === 'ping') {
      return reply.send({
        jsonrpc: '2.0',
        id,
        result: {},
      });
    }

    // 3. tools/list
    if (method === 'tools/list') {
      return reply.send({
        jsonrpc: '2.0',
        id,
        result: {
          tools: GTM_MCP_TOOLS,
        },
      });
    }

    // 4. tools/call
    if (method === 'tools/call') {
      const toolName = params?.name;
      const toolArgs = params?.arguments || {};
      let workspaceId: string;
      try {
        workspaceId = parseWorkspaceId((req.query as { workspaceId?: string })?.workspaceId);
      } catch (err: any) {
        return reply.send({
          jsonrpc: '2.0',
          id,
          error: {
            code: -32602,
            message: err?.message || 'Invalid workspaceId parameter',
          },
        });
      }
      try {
        const result = await executeGtmToolCall(toolName, toolArgs, workspaceId);
        return reply.send({
          jsonrpc: '2.0',
          id,
          result,
        });
      } catch (err: any) {
        return reply.send({
          jsonrpc: '2.0',
          id,
          error: {
            code: -32603,
            message: err?.message || 'Tool execution error',
          },
        });
      }
    }

    // Fallback for unknown methods
    return reply.send({
      jsonrpc: '2.0',
      id,
      error: {
        code: -32601,
        message: `Method not found: ${method}`,
      },
    });
  };

  // Register JSON-RPC POST handlers on all possible endpoints
  fastify.post('/mcp', handleJsonRpc);
  fastify.post('/mcp/sse', handleJsonRpc);
  fastify.post('/sse', handleJsonRpc);

  // 1. MCP SSE connection endpoint (GET /mcp/sse and GET /sse)
  const handleSseStream = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!verifyMcpAuth(req, reply)) return;

    let workspaceId: string;
    try {
      workspaceId = parseWorkspaceId((req.query as { workspaceId?: string })?.workspaceId);
    } catch (err: any) {
      return reply.status(400).send({ error: err?.message || 'Invalid workspaceId parameter' });
    }

    reply.hijack();
    const mcpServer = createGtmMcpServer(workspaceId);
    const transport = new SSEServerTransport('/mcp/messages', reply.raw);
    const sessionId = transport.sessionId;
    activeTransports.set(sessionId, transport);

    reply.raw.on('close', () => {
      activeTransports.delete(sessionId);
    });

    await mcpServer.connect(transport);
  };

  fastify.get('/mcp/sse', handleSseStream);
  fastify.get('/sse', handleSseStream);

  // 2. MCP POST message endpoint (POST /mcp/messages)
  fastify.post('/mcp/messages', async (req: FastifyRequest, reply: FastifyReply) => {
    if (!verifyMcpAuth(req, reply)) return;

    const { sessionId } = req.query as { sessionId?: string };

    if (!sessionId || !activeTransports.has(sessionId)) {
      return reply.status(404).send({
        error: 'Session not found',
        message: `No active MCP SSE session found with sessionId: ${sessionId}`,
      });
    }

    const transport = activeTransports.get(sessionId)!;
    reply.hijack();

    await transport.handlePostMessage(req.raw, reply.raw);
  });

  // 3. MCP Discovery & Health endpoint (GET /mcp)
  fastify.get('/mcp', async (req: FastifyRequest, reply: FastifyReply) => {
    return reply.send({
      name: 'SignalFlow GTM MCP Server',
      protocolVersion: '2024-11-05',
      status: 'active',
      transports: {
        http: '/mcp',
        sse: '/mcp/sse',
        messages: '/mcp/messages',
      },
      authRequired: Boolean(process.env.GUILDS_MCP_AUTH_TOKEN),
      documentation: '/docs/GUILDS_GTM_INTEGRATION.md',
    });
  });
}
