import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createBridge } from './bridge.mts';
import { serve } from './stdio.mts';
import { publicFailure } from './shared.mts';
import { updateMonitor } from './updateMonitor.mts';

async function main() {
  const [command, ...args] = process.argv.slice(2);
  const { values } = parseArgs({
    args, options: {
      home: { type: 'string' }, origin: { type: 'string' }, 'origin-3d': { type: 'string' }, port: { type: 'string' },
      locale: { type: 'string' }, offline: { type: 'boolean' },
    },
  });
  const home = resolve(values.home ?? resolve(homedir(), '.magic-perler-canvas'));
  const updates = updateMonitor({
    home, offline: values.offline || process.env.MAGIC_PERLER_MCP_OFFLINE === '1',
  });
  if (command === 'serve') {
    const { origin, locale, port } = values;
    return serve(createBridge(home, undefined, { origin, origin3d: values['origin-3d'], locale, port }), () => updates.notice());
  }
  if (command === 'check-update') {
    const result = await updates.check(true);
    process.stdout.write(result.message + '\n');
    if (result.status === 'required') process.exitCode = 2;
    else if (result.status === 'offline' || result.status === 'unavailable') process.exitCode = 1;
    return;
  }
  throw new Error();
}

main().catch(error => {
  process.stderr.write(publicFailure(error).code + '\n');
  process.exitCode = 1;
});
