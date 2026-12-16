import { AccessFile, type Access } from './access.mts';
import { Creations, launchUrl, openBrowser } from './creation.mts';
import { listen, type Peer } from './socket.mts';
import { PageRequests } from './rpc.mts';
import { checkedReply } from './replies.mts';
import { CanvasError, LIMITS, ensure, type Acceptance, type CanvasResult, type PageFrame, type ToolCall } from './shared.mts';
import type { Bridge } from './stdio.mts';

export function createBridge(file: AccessFile, launch = openBrowser): Bridge {
  const create = new Creations(file.home);
  const rpc = new PageRequests();
  let listener: ReturnType<typeof listen> | undefined;
  let active: { peer: Peer; secret: string; canvasId?: string } | undefined;
  let lastActivity = Date.now(), closed = false;
  let failedPermit = 0;

  function end(code?: string) {
    const peer = active?.peer;
    const socket = listener;
    active = undefined;
    listener = undefined;
    rpc.clear();
    create.end(code);
    peer?.close();
    socket?.stop();
  }

  function accept(peer: Peer, claim: string | null, setup: Access): Acceptance {
    ensure(listener?.access === setup && !active, 'SESSION_ACTIVE');
    const pending = create.pending;
    if (pending) {
      ensure(setup.allowCreate && pending.launch === claim && pending.expires > Date.now(), 'SCOPE_DENIED');
    } else {
      ensure(claim === null && setup.attachUntil > Date.now(), 'SCOPE_DENIED');
    }
    const access = file.consume(setup);
    active = { peer, secret: access.secret };
    lastActivity = Date.now();
    if (pending) create.progress('creating');
    return {
      launch: claim, allowCreate: access.allowCreate, binding: setup.pending ? access.secret : undefined,
      size: pending ? { width: pending.width, height: pending.height } : null,
    };
  }

  function receive(peer: Peer, message: PageFrame) {
    ensure(active?.peer === peer, 'SCOPE_DENIED');
    if (message.kind === 'failed') {
      ensure(create.pending, 'SCOPE_DENIED');
      return end(message.code);
    }
    if (message.kind === 'restoring') {
      ensure(create.pending?.phase === 'creating', 'SCOPE_DENIED');
      return create.progress('restoring');
    }
    if (message.kind === 'ready') {
      ensure(!active.canvasId, 'SCOPE_DENIED');
      create.bind(message);
      active.canvasId = message.canvasId;
      lastActivity = Date.now();
      return;
    }
    if (message.kind === 'result' || message.kind === 'error') {
      ensure(active.canvasId, 'SCOPE_DENIED');
      rpc.receive(message);
    }
  }

  function start(setup: Access) {
    if (listener && listener.access.secret === setup.secret && listener.access.attachUntil === setup.attachUntil) {
      return listener;
    }
    listener?.stop();
    const socket = listen(setup, {
      available: () => !closed && !active && (Boolean(create.pending) || setup.attachUntil > Date.now()),
      accept, receive,
      disconnect: peer => { if (active?.peer === peer) end(); },
    }, () => {
      if (listener !== socket) return;
      failedPermit = setup.attachUntil;
      end('LAUNCH_FAILED');
    });
    listener = socket;
    return socket;
  }

  function refresh() {
    if (closed) return;
    const setup = file.read();
    const time = Date.now();
    if (create.pending && time >= create.pending.expires) return end();
    if (active) {
      const limit = active.canvasId ? LIMITS.idleMs : LIMITS.restoreMs;
      if (setup?.secret !== active.secret || time - lastActivity > limit) end();
    } else if (create.pending) {
      if (!setup || listener?.access.secret !== setup.secret || (setup.pending && setup.attachUntil <= time)) end();
    } else if (setup && setup.attachUntil > time && setup.attachUntil !== failedPermit) {
      start(setup);
    } else if (listener) end();
  }

  const watcher = setInterval(() => {
    try { refresh(); } catch { end(); }
  }, 300);
  watcher.unref();

  async function creationReceipt(receipt: CanvasResult, signal: AbortSignal, query: boolean) {
    if (receipt.status !== 'ready') return receipt;
    const target = active;
    ensure(target && target.canvasId === receipt.canvasId, 'SESSION_ENDED');
    const inspect = { name: 'canvas_inspect', args: {} } as const;
    const state = checkedReply(inspect, await rpc.send(target.peer, inspect, signal), target.canvasId!);
    ensure(target === active && file.read()?.secret === target.secret, 'SESSION_ENDED');
    if (state.state === 'paused') {
      ensure(query, 'PAUSED');
      return { status: receipt.status };
    }
    ensure(state.canvasId === receipt.canvasId, 'SESSION_ENDED');
    return receipt;
  }

  async function call(request: ToolCall, signal: AbortSignal) {
    ensure(!closed && !signal.aborted, 'CANCELLED');
    refresh();
    if (request.name === 'canvas_create') {
      const args = request.args;
      const prior = create.prior(args);
      if (prior) return creationReceipt(prior, signal, false);
      if (Boolean(create.pending)) throw new CanvasError('CREATE_IN_PROGRESS');
      ensure(!active, 'SESSION_ACTIVE');
      const setup = file.read();
      ensure(setup?.allowCreate && (!setup.pending || setup.attachUntil > Date.now()), 'SETUP_REQUIRED');
      const pending = create.reserve(args, setup);
      const socket = start(setup);
      if (await socket.ready && create.pending === pending) {
        if (signal.aborted) end('CANCELLED');
        else void launch(launchUrl(setup, pending.launch)).catch(() => {
          if (create.pending === pending && !active) end('LAUNCH_FAILED');
        });
      }
      return create.result(args.requestId);
    }
    if (request.name === 'canvas_result' && request.args.scope === 'create') {
      ensure(!active || !active.canvasId || file.read()?.secret === active.secret, 'SESSION_ENDED');
      return creationReceipt(create.result(request.args.requestId), signal, true);
    }
    if (!active && listener) await listener.ready;
    if (!active?.canvasId) throw new CanvasError(create.pending ? 'CREATE_IN_PROGRESS' : 'NOT_CONNECTED');
    if (request.name !== 'canvas_inspect') ensure(request.args.canvasId === active.canvasId, 'SCOPE_DENIED');
    const canvasId = active.canvasId;
    const target = active;
    const result = await rpc.send(target.peer, request, signal);
    ensure(active === target && file.read()?.secret === target.secret, 'SESSION_ENDED');
    lastActivity = Date.now();
    return checkedReply(request, result, canvasId);
  }

  return { call, close() { closed = true; clearInterval(watcher); end(); } };
}
