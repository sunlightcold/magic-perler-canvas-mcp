import { ensure } from './drawing';
import { CANVAS_MAJOR, CANVAS_VERSION } from './tools';

export const SOCKET_PATH = '/canvas/' + CANVAS_MAJOR;
export const DISCOVERY_PATH = SOCKET_PATH + '/discover';
export const DISCOVERY_PORTS = [38621, 38622, 38623, 38624, 38625] as const;
export const MAX_WIRE_BYTES = 2_097_152;
export const RANDOM_KEY = /^[A-Za-z0-9_-]{43}$/;
export const PUBLIC_KEY = /^B[A-Za-z0-9_-]{86}$/;
export const MIN_PORT = 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

function encode(bytes: Uint8Array) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function decode(text: string) {
  const bytes = Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
  ensure(encode(bytes) === text, 'INVALID_INPUT');
  return bytes;
}

export const randomKey = () => encode(crypto.getRandomValues(new Uint8Array(32)));

// Private keys are non-extractable and never leave the process or tab.
const curve = { name: 'ECDH', namedCurve: 'P-256' };

export async function exchangeKeys() {
  const keys = await crypto.subtle.generateKey(curve, false, ['deriveBits']);
  const publicKey = encode(new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey)));
  async function bind(peer: string) {
    ensure(PUBLIC_KEY.test(peer), 'SCOPE_DENIED');
    const other = await crypto.subtle.importKey('raw', decode(peer), curve, false, []);
    const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: other }, keys.privateKey, 256);
    return crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  }
  return { publicKey, bind };
}

export interface DesktopLaunch {
  version: typeof CANVAS_VERSION | 'canvas.v1';
  kind?: '3d';
  action: 'create' | 'connect';
  editorRef?: string;
  launch: string;
  port: number;
  publicKey: string;
}

export function parseLaunch(fragment: string): DesktopLaunch | undefined {
  const match = /^#(create|connect|create3d|connect3d)=(?:(v\d+)\.)?([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.([1-9]\d{3,4})\.([\w-]{87})(?:\.([0-9a-f]{12}))?$/.exec(fragment);
  if (!match) return;
  const [, action, major, launch, portText, publicKey, editorRef] = match;
  if (major && major !== CANVAS_MAJOR) return;
  if (!PUBLIC_KEY.test(publicKey) || (editorRef && !action.startsWith('connect'))) return;
  const port = Number(portText);
  if (port < MIN_PORT || port > 65535) return;
  // Only earlier automatic launches had an ephemeral key but no version marker.
  return { version: major ? CANVAS_VERSION : 'canvas.v1', launch, port, publicKey,
    action: action.startsWith('create') ? 'create' : 'connect',
    ...(action.endsWith('3d') ? { kind: '3d' as const } : {}), ...(editorRef ? { editorRef } : {}) };
}

interface Handshake {
  version?: DesktopLaunch['version'];
  binding: CryptoKey;
  origin: string;
  port: number;
  server: string;
  browser: string;
}

function iv(sequence: number) {
  ensure(Number.isSafeInteger(sequence) && sequence > 0 && sequence <= 0xffffffff, 'LIMIT_EXCEEDED');
  const value = new Uint8Array(12);
  new DataView(value.buffer).setUint32(8, sequence);
  return value;
}

/** Fresh independent keys per connection and direction. Both peers authenticate an empty-scope handshake first. */
export async function channelKeys(handshake: Handshake, role: 'page' | 'helper') {
  const { binding, origin, port, server, browser, version = CANVAS_VERSION } = handshake;
  ensure(RANDOM_KEY.test(server) && RANDOM_KEY.test(browser), 'INVALID_INPUT');
  const derive = (direction: string, usage: KeyUsage) => crypto.subtle.deriveKey({
    name: 'HKDF', hash: 'SHA-256', salt: decode(server),
    info: encoder.encode(JSON.stringify([version, origin, port, browser, direction])),
  }, binding, { name: 'AES-GCM', length: 256 }, false, [usage]);
  const [outgoing, incoming] = await Promise.all([
    derive(role, 'encrypt'), derive(role === 'page' ? 'helper' : 'page', 'decrypt'),
  ]);
  let sent = 0, received = 0;
  return {
    async seal(value: unknown) {
      const sequence = ++sent;
      const bytes = encoder.encode(JSON.stringify(value));
      ensure(bytes.length < MAX_WIRE_BYTES * 0.75 - 64, 'LIMIT_EXCEEDED');
      const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv(sequence) }, outgoing, bytes);
      return sequence + '.' + encode(new Uint8Array(data));
    },
    async open(frame: string): Promise<unknown> {
      const prefix = received + 1 + '.';
      ensure(frame.length <= MAX_WIRE_BYTES && frame.startsWith(prefix), 'SCOPE_DENIED');
      const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv(received + 1) }, incoming,
        decode(frame.slice(prefix.length)));
      const value: unknown = JSON.parse(decoder.decode(data));
      received++;
      return value;
    },
  };
}

export type Channel = Awaited<ReturnType<typeof channelKeys>>;
