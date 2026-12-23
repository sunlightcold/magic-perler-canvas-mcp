import { WebSocket, WebSocketServer } from 'ws';
import type { IncomingMessage } from 'node:http';
import type { Access } from './access.mts';
import {
  CANVAS_VERSION, DISCOVERY_PORTS, LIMITS, MAX_WIRE_BYTES, SOCKET_PATH, channelKeys, ensure, fromPage,
  intent, ordered, proof, randomKey, type Acceptance, type Channel, type HelperFrame, type PageFrame,
} from './shared.mts';

export interface Peer {
  send: (message: HelperFrame) => void;
  close: () => void;
}
interface Callbacks {
  accept: (peer: Peer, launch: string, access: Access) => Acceptance;
  receive: (peer: Peer, message: PageFrame) => void;
  disconnect: (peer: Peer) => void;
  available: () => boolean;
}

function connect(ws: WebSocket, setup: Access, callbacks: Callbacks) {
  const server = randomKey();
  let channel: Channel | undefined;
  let closed = false;
  let last = Date.now();
  const close = () => {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    ws.terminate();
    callbacks.disconnect(peer);
  };
  const read = ordered(close), write = ordered(close);
  const deliver = (message: unknown) => write(async () => {
    const frame = await channel!.seal(message);
    if (!closed) ws.send(frame);
  });
  const peer: Peer = { send: deliver, close };
  const timer = setInterval(() => {
    if (Date.now() - last > (channel ? 3 : 1) * LIMITS.heartbeatMs) return close();
    if (channel) deliver({ kind: 'heartbeat' });
  }, LIMITS.heartbeatMs);
  ws.on('error', close).on('close', close);
  ws.on('message', (raw, isBinary) => read(async () => {
    if (closed) return;
    ensure(!isBinary && Buffer.isBuffer(raw) && raw.length <= MAX_WIRE_BYTES, 'SCOPE_DENIED');
    if (!channel) {
      ensure(raw.length <= 2048, 'SCOPE_DENIED');
      const frame = proof.parse(JSON.parse(raw.toString()));
      const binding = await setup.exchange.bind(frame.publicKey);
      const fresh = await channelKeys({
        server, browser: frame.browser, origin: setup.origin, port: setup.port, binding,
      }, 'helper');
      const proposal = intent.parse(await fresh.open(frame.data));
      ensure(!closed, 'SCOPE_DENIED');
      const response = callbacks.accept(peer, proposal.launch, setup);
      channel = fresh;
      deliver(response);
    } else {
      const message = fromPage.parse(await channel.open(raw.toString()));
      if (closed) return;
      if (message.kind !== 'heartbeat') callbacks.receive(peer, message);
    }
    last = Date.now();
  }));
  ws.send(JSON.stringify({ version: CANVAS_VERSION, server }));
}

export function listen(access: Access, callbacks: Callbacks, failed: () => void) {
  let server: WebSocketServer;
  let reached = false;
  let closed = false;
  let settle!: (ok: boolean) => void;
  const ready = new Promise<boolean>(resolve => { settle = resolve; });
  function stop() {
    if (closed) return;
    closed = true;
    settle(false);
    for (const ws of server.clients) ws.terminate();
    server.close();
  }
  function bind(port: number) {
    server = new WebSocketServer({
      host: '127.0.0.1', port, perMessageDeflate: false, maxPayload: MAX_WIRE_BYTES,
      verifyClient({ origin, req }: { origin: string; req: IncomingMessage }) {
        return callbacks.available() && server.clients.size < 4 &&
          req.socket.remoteAddress === '127.0.0.1' && req.headers.host === '127.0.0.1:' + access.port &&
          req.url === SOCKET_PATH && origin === access.origin && !req.headers['sec-websocket-protocol'] &&
          !req.headers['x-forwarded-for'] && !req.headers.forwarded;
      },
    });
    server.on('connection', ws => {
      reached = true;
      connect(ws, access, callbacks);
    });
    server.once('listening', () => {
      const address = server.address();
      if (!address || typeof address === 'string') return stop();
      // A system ephemeral range may overlap the browser's discovery range.
      if (DISCOVERY_PORTS.some(candidate => candidate === address.port)) {
        server.close();
        return bind(0);
      }
      access.port = address.port;
      settle(true);
    });
    server.on('error', (error: NodeJS.ErrnoException) => {
      if (closed) return;
      if (port && (error.code === 'EADDRINUSE' || error.code === 'EACCES')) {
        server.close();
        return bind(0);
      }
      stop();
      failed();
    });
  }
  bind(access.port);
  return { ready, stop, access, reached: () => reached };
}
