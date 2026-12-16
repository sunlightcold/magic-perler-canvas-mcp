import { ensure } from './drawing';
import { CANVAS_VERSION } from './tools';

export const SOCKET_PATH = '/canvas/v1';
export const MAX_WIRE_BYTES = 2_097_152;
export const RANDOM_KEY = /^[A-Za-z0-9_-]{43}$/;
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

export function parsePairing(text: string) {
  const match = /^MP1\.([1-9][0-9]{3,4})\.([A-Za-z0-9_-]{43})$/.exec(text.trim());
  ensure(match && Number(match[1]) >= MIN_PORT && Number(match[1]) <= 65535, 'INVALID_INPUT');
  ensure(decode(match[2]).length === 32, 'INVALID_INPUT');
  return { port: Number(match[1]), secret: match[2] };
}

export async function importBinding(secret: string) {
  ensure(RANDOM_KEY.test(secret), 'INVALID_INPUT');
  return crypto.subtle.importKey('raw', decode(secret), 'HKDF', false, ['deriveKey']);
}

interface Handshake {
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
  const { binding, origin, port, server, browser } = handshake;
  ensure(RANDOM_KEY.test(server) && RANDOM_KEY.test(browser), 'INVALID_INPUT');
  const derive = (direction: string, usage: KeyUsage) => crypto.subtle.deriveKey({
    name: 'HKDF', hash: 'SHA-256', salt: decode(server),
    info: encoder.encode(JSON.stringify([CANVAS_VERSION, origin, port, browser, direction])),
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
