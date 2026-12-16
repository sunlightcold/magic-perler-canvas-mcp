import type { Peer } from './socket.mts';
import { CanvasError, ensure, type CanvasResult, type ToolCall, type PageFrame } from './shared.mts';

type Reply = Extract<PageFrame, { kind: 'result' | 'error' }>;
const timeoutMs = 15_000;

export class PageRequests {
  private pending = new Map<string, (response: Reply | CanvasError) => void>();
  private sequence = 0;

  send(peer: Peer, call: ToolCall, signal: AbortSignal) {
    ensure(!signal.aborted, 'CANCELLED');
    ensure(this.pending.size < 16, 'RATE_LIMITED');
    const id = String(++this.sequence);
    return new Promise<CanvasResult>((resolve, reject) => {
      const cancel = () => {
        peer.send({ kind: 'cancel', id });
        finish(new CanvasError(signal.aborted ? 'CANCELLED' : 'RESULT_UNKNOWN'));
      };
      const timer = setTimeout(cancel, timeoutMs);
      const finish = (value: Reply | CanvasError) => {
        this.pending.delete(id);
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
        if (value instanceof CanvasError) reject(value);
        else if (value.kind === 'error') reject(new CanvasError(value.error.code, value.error.field));
        else resolve(value.result);
      };
      this.pending.set(id, finish);
      signal.addEventListener('abort', cancel, { once: true });
      peer.send({ kind: 'request', id, name: call.name, args: call.args });
    });
  }

  receive(reply: Reply) {
    this.pending.get(reply.id)?.(reply);
  }

  clear() {
    for (const finish of this.pending.values()) finish(new CanvasError('SESSION_ENDED'));
  }
}
