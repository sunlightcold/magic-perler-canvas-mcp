import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { AccessFile } from './access.mts';
import { createBridge } from './bridge.mts';
import { serve } from './stdio.mts';
import { publicFailure } from './shared.mts';
import { updateMonitor } from './updateMonitor.mts';

async function main() {
  const [command, ...args] = process.argv.slice(2);
  const { values } = parseArgs({
    args, options: {
      home: { type: 'string' }, origin: { type: 'string' }, port: { type: 'string' },
      locale: { type: 'string' }, 'allow-create': { type: 'boolean' }, offline: { type: 'boolean' },
    },
  });
  const file = new AccessFile(resolve(values.home ?? resolve(homedir(), '.magic-perler-canvas')));
  const updates = updateMonitor({
    home: file.home, offline: values.offline || process.env.MAGIC_PERLER_MCP_OFFLINE === '1',
  });
  if (command === 'forget') return file.forget();
  if (command === 'serve') {
    return serve(createBridge(file), async () => file.read() ? updates.notice() : undefined);
  }
  if (command === 'check-update') {
    const result = await updates.check(true);
    process.stdout.write(result.message + '\n');
    if (result.status === 'required') process.exitCode = 2;
    else if (result.status === 'offline' || result.status === 'unavailable') process.exitCode = 1;
    return;
  }
  if (command !== 'attach' && !(command === 'pair' && values.origin)) throw new Error();
  const notice = await updates.notice();
  if (notice) process.stderr.write(notice.message + '\n');
  if (notice?.status === 'required') {
    process.exitCode = 2;
    return;
  }
  if (command === 'pair' && values.origin) {
    const code = await file.pair({
      origin: values.origin, locale: values.locale, port: values.port, allowCreate: !!values['allow-create'],
    });
    process.stdout.write(code + '\n');
  } else file.arm();
}

main().catch(error => {
  process.stderr.write(publicFailure(error).code + '\n');
  process.exitCode = 1;
});
