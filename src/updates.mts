import { z } from 'zod';
import { name } from '../package.json';

const repository = 'sunlightcold/magic-perler-canvas-mcp';
export const releasesUrl = 'https://github.com/' + repository + '/releases';
export type Request = (url: string, options: RequestInit) => Promise<Response>;

// Published tags use only X.Y.Z or X.Y.Z-preview.N. Never interpret arbitrary tag text as a path.
const part = '(0|[1-9][0-9]{0,8})';
const pattern = new RegExp('^' + part + '\\.' + part + '\\.' + part + '(?:-preview\\.' + part + ')?$');
const releaseVersion = z.string().max(48).regex(pattern);
const protocols = z.array(z.string().regex(/^canvas\.v[1-9][0-9]{0,3}$/)).min(1).max(8);

export function compare(left: string, right: string) {
  const parts = (value: string) => pattern.exec(releaseVersion.parse(value))!.slice(1)
    .map(item => item === undefined ? Infinity : Number(item));
  const a = parts(left), b = parts(right);
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] > b[i] ? 1 : -1;
  }
  return 0;
}

export const release = z.strictObject({
  latest: releaseVersion, minimum: releaseVersion, protocols,
}).refine(item => compare(item.minimum, item.latest) <= 0);
export type Release = z.infer<typeof release>;

export function parseManifest(data: unknown, latest: string): Release {
  const { canvasCompatibility } = z.object({
    name: z.literal(name), version: z.literal(latest), tag: z.literal('v' + latest),
    serverName: z.literal('perler_canvas'), transport: z.literal('stdio'),
    asset: z.literal(name + '-' + latest + '.mjs'), sha256: z.string().regex(/^[a-f0-9]{64}$/i),
    canvasCompatibility: z.object({ minimumHelperVersion: releaseVersion, supportedProtocols: protocols }),
  }).parse(data);
  return release.parse({
    latest, minimum: canvasCompatibility.minimumHelperVersion, protocols: canvasCompatibility.supportedProtocols,
  });
}

async function getJson(request: Request, url: string, limit: number, signal: AbortSignal): Promise<unknown> {
  const response = await request(url, {
    signal, redirect: 'error', credentials: 'omit', headers: { 'User-Agent': name },
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw Error();
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    limit -= value.length;
    if (limit < 0) {
      await reader.cancel();
      throw Error();
    }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

const listing = z.array(z.object({
  tag_name: z.string(), draft: z.boolean(), prerelease: z.boolean(),
  assets: z.array(z.object({ name: z.string(), state: z.string() })),
})).max(30);

export async function checkRelease(current: string, request: Request = fetch): Promise<Release | null> {
  const signal = AbortSignal.timeout(3000);
  const items = listing.parse(await getJson(request,
    'https://api.github.com/repos/' + repository + '/releases?per_page=30', 2 * 1024 * 1024, signal));
  let latest = current;
  for (const item of items) {
    if (item.draft || !item.tag_name.startsWith('v')) continue;
    const candidate = item.tag_name.slice(1);
    if (!releaseVersion.safeParse(candidate).success || compare(candidate, latest) <= 0) continue;
    if (!current.includes('-') && (item.prerelease || candidate.includes('-'))) continue;
    const zip = name + '-' + candidate + '.zip';
    if (item.assets.some(asset => asset.name === zip && asset.state === 'uploaded')) latest = candidate;
  }
  if (latest === current) return null;
  const url = 'https://raw.githubusercontent.com/' + repository + '/v' + latest + '/install.json';
  return parseManifest(await getJson(request, url, 65536, signal), latest);
}
