import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

export const bin = fileURLToPath(new URL('../dist/cli.mjs', import.meta.url));
export function sandbox(executable = bin) {
  const home = mkdtempSync(resolve(tmpdir(), 'canvas-mcp-test-'));
  const command = (...args) => execFileSync(process.execPath, [executable, ...args, '--home', home],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, MAGIC_PERLER_MCP_OFFLINE: '1' } }).trim();
  async function connect(env = {}, entry = executable, mode = 'legacy') {
    const client = new Client({ name: 'isolated-canvas-test', version: '1' }, { versionNegotiation: { mode } });
    const transport = new StdioClientTransport({
      command: process.execPath, args: [entry, 'serve', '--home', home], stderr: 'pipe',
      env: { HOME: home, MAGIC_PERLER_MCP_OFFLINE: '1', ...env },
    });
    await client.connect(transport);
    const call = (name, args = {}) => client.callTool({ name, arguments: args });
    return { client, call, close: () => client.close(), transport };
  }
  return { home, connect, command, remove: () => rmSync(home, { recursive: true, force: true }) };
}
