import { randomUUID } from 'node:crypto';
import { accessFactory, type LaunchSettings, type Access } from './access.mts';
import { Creations, launchUrl, openBrowser } from './creation.mts';
import { listen, type Peer } from './socket.mts';
import { publish } from './discovery.mts';
import { PageRequests } from './rpc.mts';
import { checkedReply } from './replies.mts';
import { CanvasError, LIMITS, ensure, type Acceptance, type CanvasResult, type PageFrame, type ToolCall } from './shared.mts';
import type { Bridge } from './stdio.mts';

// A slow connection alone is not evidence of a missing browser grant.
// Allow a full discovery round in case the user has granted it since copying.
const permissionDelayMs = 6000;
const consentMessages = {
  prompt: '请提醒用户一次，若浏览器正在询问是否允许访问「设备上的应用」或「本地网络」，请在原画布选择「允许」。',
  denied: '请提醒用户一次，若原画布仍阻止本机访问，可在地址栏左侧的网站设置中允许「设备上的应用」或「本地网络」。',
};

export function createBridge(home: string, launch = openBrowser, options: LaunchSettings = {}): Bridge {
  const create = new Creations(home);
  const temporary = accessFactory(home, options);
  const rpc = new PageRequests();
  let discovery: ReturnType<typeof publish> | undefined;
  let listener: ReturnType<typeof listen> | undefined;
  let active: { kind: Access['kind']; peer: Peer; canvasId?: string; editorRef?: string } | undefined;
  let lastActivity = Date.now(), closed = false;
  let opening: { kind: Access['kind']; access: Promise<Access> } | undefined;
  let invitation: {
    launch: string; editorRef?: string; browserAccess?: keyof typeof consentMessages; notified: boolean;
  } | undefined;
  let expires = 0;

  async function automatic(kind: Access['kind'] = '2d') {
    opening ??= { kind, access: temporary(kind) };
    ensure(opening.kind === kind, 'SESSION_ACTIVE');
    try { return await opening.access; }
    finally { opening = undefined; }
  }

  function stopDiscovery() {
    discovery?.stop();
    discovery = undefined;
    invitation = undefined;
  }

  function disconnect() {
    const peer = active?.peer;
    const socket = listener;
    active = undefined;
    stopDiscovery();
    listener = undefined;
    rpc.clear();
    peer?.close();
    socket?.stop();
  }

  function end(code?: string) {
    create.end(code);
    disconnect();
  }

  function accept(peer: Peer, claim: string, setup: Access): Acceptance {
    ensure(listener?.access === setup && !active, 'SESSION_ACTIVE');
    const pending = create.pending;
    ensure(claim === (pending?.launch ?? invitation?.launch) && Date.now() < expires, 'SCOPE_DENIED');
    active = { peer, kind: setup.kind, editorRef: invitation?.editorRef };
    stopDiscovery();
    lastActivity = Date.now();
    if (pending) create.progress('creating');
    return {
      launch: claim, allowCreate: !!pending,
      size: pending?.size ?? null,
      ...(setup.kind === '3d' ? { kind: '3d' as const } : {}),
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
    if (message.kind === 'ready' || message.kind === 'ready3d') {
      ensure((message.kind === 'ready3d') === (active.kind === '3d'), 'SCOPE_DENIED');
      ensure(!active.canvasId && active.editorRef === message.editorRef, 'SCOPE_DENIED');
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
    expires = Date.now() + LIMITS.openMs;
    const socket = listen(setup, {
      available: () => !closed && !active && Date.now() < expires,
      accept, receive,
      disconnect: peer => { if (active?.peer === peer) end(); },
    }, () => {
      if (listener !== socket) return;
      end('LAUNCH_FAILED');
    });
    listener = socket;
    return socket;
  }

  function refresh() {
    if (!listener) return;
    const time = Date.now();
    if (active) {
      const limit = active.canvasId ? LIMITS.idleMs : LIMITS.restoreMs;
      if (time - lastActivity > limit) end();
    } else if (time >= expires) end();
  }

  const watcher = setInterval(refresh, LIMITS.heartbeatMs);
  watcher.unref();

  async function creationReceipt(receipt: CanvasResult, signal: AbortSignal, query: boolean) {
    if (receipt.status !== 'ready') return receipt;
    const target = active;
    ensure(target && target.canvasId === receipt.canvasId, 'SESSION_ENDED');
    const inspect = { name: 'canvas_inspect', args: {} } as const;
    const state = checkedReply(inspect, await rpc.send(target.peer, inspect, signal), target.canvasId!, target.kind);
    ensure(target === active, 'SESSION_ENDED');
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
    if (request.name === 'canvas_connect') {
      const { editorRef, browserAccess, kind = '2d' } = request.args;
      const waiting = () => ({ status: 'processing', retryAfterMs: 1000, expiresInMs: Math.max(0, expires - Date.now()) });
      const existing = () => {
        ensure(invitation && listener?.access.kind === kind && invitation.editorRef === editorRef, 'SESSION_ACTIVE');
        invitation.browserAccess = browserAccess;
        return waiting();
      };
      if (active?.canvasId && active.kind !== kind) end();
      if (active?.canvasId) {
        const target = active;
        const reply = await rpc.send(target.peer, request, signal);
        ensure(target === active, 'SESSION_ENDED');
        if (reply.status === 'connected') return { status: 'connected' };
        ensure(reply.status === 'reconnect', 'SCOPE_DENIED');
        end();
      }
      if (invitation) return existing();
      ensure(!listener && !active, 'SESSION_ACTIVE');
      const setup = await automatic(request.args.kind);
      ensure(!closed && !signal.aborted, 'CANCELLED');
      if (invitation) return existing();
      ensure(!listener && !active, 'SESSION_ACTIVE');
      const pending = { launch: randomUUID(), editorRef, browserAccess, notified: false };
      invitation = pending;
      const socket = start(setup);
      ensure(await socket.ready && invitation === pending, 'LAUNCH_FAILED');
      if (signal.aborted) {
        end();
        throw new CanvasError('CANCELLED');
      }
      discovery = publish(setup, pending, () => {
        if (invitation === pending) end();
      });
      ensure(await discovery.ready, 'DISCOVERY_UNAVAILABLE');
      return waiting();
    }
    if (request.name === 'canvas_create') {
      const args = request.args;
      const target = active;
      const setup = await automatic(request.args.kind);
      ensure(!closed && !signal.aborted, 'CANCELLED');
      // A concurrent call may have already opened the requested drawing.
      const prior = create.prior(args);
      if (prior) return creationReceipt(prior, signal, false);
      if (Boolean(create.pending)) throw new CanvasError('CREATE_IN_PROGRESS');
      ensure(active === target && (!active || active.canvasId), 'SESSION_ACTIVE');
      const pending = create.reserve(args);
      if (active || invitation) disconnect();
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
      return creationReceipt(create.result(request.args.requestId), signal, true);
    }
    if (!active && listener) await listener.ready;
    if (!active?.canvasId) {
      if (request.name === 'canvas_inspect' && !create.pending && (active || invitation)) {
        const progress = { state: 'connecting', retryAfterMs: 1000 };
        // Other profiles on the same origin can read discovery offers without connecting.
        if (invitation?.browserAccess && !invitation.notified && listener && !listener.reached() &&
            Date.now() >= expires - LIMITS.openMs + permissionDelayMs) {
          const browserPermission = consentMessages[invitation.browserAccess];
          invitation.notified = true;
          return { ...progress, browserPermission };
        }
        return progress;
      }
      throw new CanvasError(create.pending ? 'CREATE_IN_PROGRESS' : 'NOT_CONNECTED');
    }
    if (request.name !== 'canvas_inspect') ensure(request.args.canvasId === active.canvasId, 'SCOPE_DENIED');
    if (request.name.endsWith('_3d')) ensure(active.kind === '3d', 'SCOPE_DENIED');
    if (['canvas_layer', 'canvas_read', 'canvas_draw', 'canvas_render'].includes(request.name))
      ensure(active.kind === '2d', 'SCOPE_DENIED');
    const canvasId = active.canvasId;
    const target = active;
    const result = await rpc.send(target.peer, request, signal);
    ensure(active === target, 'SESSION_ENDED');
    lastActivity = Date.now();
    return checkedReply(request, result, canvasId, target.kind);
  }

  return { call, close() { closed = true; clearInterval(watcher); end(); } };
}
