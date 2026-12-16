import { WebSocket, WebSocketServer } from 'ws';
import type { IncomingMessage } from 'node:http';
import type { Access } from './access.mts';
import {
  CANVAS_VERSION, LIMITS, MAX_WIRE_BYTES, SOCKET_PATH, channelKeys, ensure, fromPage, importBinding,
  intent, ordered, proof, randomKey, type Acceptance, type Channel, type HelperFrame, type PageFrame,
} from './shared.mts';

export interface Peer {
  send: (message: HelperFrame) => void;
  close: () => void;
}
interface Callbacks {
  accept: (peer: Peer, launch: string | null, access: Access) => Acceptance;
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
      const fresh = await channelKeys({
        server, browser: frame.browser, origin: setup.origin, port: setup.port,
        binding: await importBinding(setup.secret),
      }, 'helper');
      const proposal = intent.parse(await fresh.open(frame.data));
      ensure(!closed && proposal.pairing === setup.pending, 'SCOPE_DENIED');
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
  const server = new WebSocketServer({
    host: '127.0.0.1', port: access.port, perMessageDeflate: false, maxPayload: MAX_WIRE_BYTES,
    verifyClient({ origin, req }: { origin: string; req: IncomingMessage }) {
      return callbacks.available() && server.clients.size < 4 &&
        req.socket.remoteAddress === '127.0.0.1' && req.headers.host === '127.0.0.1:' + access.port &&
        req.url === SOCKET_PATH && origin === access.origin && !req.headers['sec-websocket-protocol'] &&
        !req.headers['x-forwarded-for'] && !req.headers.forwarded;
    },
  });
  server.on('connection', ws => connect(ws, access, callbacks));
  let closed = false;
  const stop = () => {
    if (closed) return;
    closed = true;
    for (const ws of server.clients) ws.terminate();
    server.close();
  };
  server.on('error', () => {
    if (!closed) failed();
    stop();
  });
  const ready = new Promise<boolean>(resolve => {
    server.once('listening', () => resolve(true));
    server.once('error', () => resolve(false));
    server.once('close', () => resolve(false));
  });
  return { ready, stop, access };
}
