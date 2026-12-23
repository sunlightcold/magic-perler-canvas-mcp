import { randomInt } from 'node:crypto';
import { createServer } from 'node:http';
import type { Access } from './access.mts';
import { CANVAS_VERSION, DISCOVERY_PATH, DISCOVERY_PORTS, discoveryOffer } from './shared.mts';

// Publish only while an explicit canvas_connect is awaiting a browser.
export function publish(access: Access, pending: { launch: string; editorRef?: string }, failed: () => void) {
  const offer = JSON.stringify(discoveryOffer.parse({
    launch: pending.launch, editorRef: pending.editorRef, version: CANVAS_VERSION,
    action: 'connect', kind: access.kind === '3d' ? '3d' : undefined,
    port: access.port, publicKey: access.exchange.publicKey,
  }));
  const candidates = [...DISCOVERY_PORTS];
  const server = createServer({ maxHeaderSize: 8192 }, (req, res) => {
    const { headers, socket } = req;
    if (req.method !== 'GET' || req.url !== DISCOVERY_PATH || socket.remoteAddress !== '127.0.0.1' ||
        headers.host !== '127.0.0.1:' + socket.localPort || headers.origin !== access.origin ||
        headers.forwarded || headers['x-forwarded-for']) {
      res.writeHead(404, { Connection: 'close' }).end();
      return;
    }
    res.writeHead(200, {
      'Access-Control-Allow-Origin': access.origin,
      'Cache-Control': 'no-store', 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(offer),
      'X-Content-Type-Options': 'nosniff', Connection: 'close',
    }).end(offer);
  });
  server.maxConnections = 16;
  server.setTimeout(3000, socket => socket.destroy());
  let stopped = false;
  function bind() {
    const [port] = candidates.splice(randomInt(candidates.length), 1);
    server.listen(port, '127.0.0.1');
  }
  const ready = new Promise<boolean>(resolve => {
    server.once('listening', () => resolve(true));
    server.once('close', () => resolve(false));
    server.on('error', (error: NodeJS.ErrnoException) => {
      if (stopped) return;
      if ((error.code === 'EADDRINUSE' || error.code === 'EACCES') && candidates.length) return bind();
      resolve(false);
      failed();
    });
    bind();
  });
  return { ready, stop() {
    stopped = true;
    server.close();
    server.closeAllConnections();
  } };
}
