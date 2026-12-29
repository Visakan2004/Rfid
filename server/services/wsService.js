import { WebSocketServer } from 'ws';
import { SESSION_COOKIE_NAME } from '../middleware/auth.js';

function parseCookieHeader(header = '') {
  const out = {};
  for (const part of String(header).split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return out;
}

export function createWsService(server, authService, logger) {
  const wss = new WebSocketServer({ noServer: true });
  const clients = new Set();

  server.on('upgrade', async (request, socket, head) => {
    try {
      const url = new URL(request.url || '/', 'http://localhost');
      if (url.pathname !== '/ws') {
        socket.destroy();
        return;
      }

      const cookies = parseCookieHeader(request.headers.cookie || '');
      const session = await authService.validateSession(cookies[SESSION_COOKIE_NAME]);
      if (!session) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      wss.handleUpgrade(request, socket, head, (ws) => {
        ws.auth = session;
        wss.emit('connection', ws, request);
      });
    } catch (err) {
      logger?.error('WebSocket upgrade failed', { message: err.message });
      socket.destroy();
    }
  });

  wss.on('connection', (ws) => {
    clients.add(ws);
    ws.send(JSON.stringify({
      type: 'connected',
      timestamp: new Date().toISOString(),
      user: { id: ws.auth.user.id, fullName: ws.auth.user.full_name },
    }));

    ws.on('close', () => {
      clients.delete(ws);
    });
    ws.on('error', (err) => {
      logger?.warn('WebSocket client error', { message: err.message });
      clients.delete(ws);
    });
  });

  function broadcast(type, payload) {
    const msg = JSON.stringify({ type, payload, timestamp: new Date().toISOString() });
    for (const client of clients) {
      if (client.readyState === 1) {
        client.send(msg);
      }
    }
  }

  function sendToSession(sessionId, type, payload) {
    if (!sessionId) return 0;
    const msg = JSON.stringify({ type, payload, timestamp: new Date().toISOString() });
    let delivered = 0;
    for (const client of clients) {
      if (client.readyState === 1 && client.auth?.session?.id === sessionId) {
        client.send(msg);
        delivered += 1;
      }
    }
    return delivered;
  }

  return {
    broadcast,
    sendToSession,
    getClientCount: () => clients.size,
    close: () => wss.close(),
  };
}
