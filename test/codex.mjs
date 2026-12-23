import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import assert from 'node:assert/strict';

const endpoint = 'http://127.0.0.1:1';

export function isolatedCodexOptions(home) {
  const codexHome = join(home, 'codex-home');
  mkdirSync(codexHome, { recursive: true, mode: 0o700 });
  return {
    cwd: home,
    env: {
      HOME: home, CODEX_HOME: codexHome, PATH: process.env.PATH, TMPDIR: home,
      OPENAI_BASE_URL: endpoint + '/v1', HTTP_PROXY: endpoint, HTTPS_PROXY: endpoint,
      NO_PROXY: 'localhost,127.0.0.1', RUST_LOG: 'error',
    },
  };
}

// Omitting entry tests the registration in the temporary profile. No model turn or account is used.
export async function codexHost(home, entry) {
  const server = 'perler_canvas';
  const args = [
    'app-server',
    '-c', 'analytics.enabled=false',
    '-c', 'check_for_update_on_startup=false',
    '-c', 'openai_base_url="' + endpoint + '/v1"',
  ];
  if (entry) args.push(
    '-c', 'mcp_servers.' + server + '.command=' + JSON.stringify(process.execPath),
    '-c', 'mcp_servers.' + server + '.args=' + JSON.stringify([entry, 'serve', '--offline', '--home', home]),
  );
  const child = spawn(process.env.CANVAS_CODEX_BIN, args, {
    ...isolatedCodexOptions(home), stdio: ['pipe', 'pipe', 'pipe'],
  });
  const output = createInterface({ input: child.stdout });
  let sequence = 0;
  const jobs = new Map();
  const send = data => child.stdin.write(JSON.stringify(data) + '\n');
  output.on('line', line => {
    const message = JSON.parse(line);
    if (message.method && message.id !== undefined) {
      return send({ id: message.id, error: { code: -32601, message: 'No interactive actions in this test' } });
    }
    jobs.get(message.id)?.(message);
  });
  child.stderr.resume();
  const request = (method, params) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => reject(Error('Timeout ' + method)), 20000);
    jobs.set(id, response => {
      clearTimeout(timer);
      jobs.delete(id);
      if (response.error) reject(Error(method + ' ' + response.error.message.slice(0, 240)));
      else resolve(response.result);
    });
    send({ method, params, id });
  });
  const close = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, 'exit');
    child.stdin.end();
    const timer = setTimeout(() => child.kill(), 3000);
    await exited;
    clearTimeout(timer);
  };
  try {
    const init = await request('initialize', {
      clientInfo: { name: 'isolated_canvas_test', version: '1.0' }, capabilities: { experimentalApi: true },
    });
    send({ method: 'initialized', params: {} });
    const { thread } = await request('thread/start', {
      cwd: home, ephemeral: true, sandbox: 'read-only', approvalPolicy: 'never',
    });
    const { data } = await request('mcpServerStatus/list', {
      threadId: thread.id, serverName: server, detail: 'full',
    });
    const found = data.find(item => item.name === server);
    assert.ok(found?.tools?.canvas_connect && found.tools.canvas_create && found.tools.canvas_layer);
    console.log('Codex app-server discovered canvas tools', init.userAgent?.split(' ')[0]);
    const call = (tool, args = {}) => request('mcpServer/tool/call', {
      threadId: thread.id, server, tool, arguments: args,
    });
    const listSkills = async () => {
      const { data } = await request('skills/list', { cwds: [home], forceReload: true });
      return data.flatMap(result => result.skills);
    };
    return { call, close, listSkills, tools: Object.keys(found.tools) };
  } catch (error) {
    await close();
    throw error;
  }
}
