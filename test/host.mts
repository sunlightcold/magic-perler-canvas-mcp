import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { serve } from '../src/stdio.mts';
import { AccessFile } from '../src/access.mts';
import { createBridge } from '../src/bridge.mts';
import { updateMonitor } from '../src/updateMonitor.mts';

// The only test substitution in the helper is OS browser launch. Never open the user's default browser.
const home = process.argv.at(-1)!;
const file = new AccessFile(home);
const updates = updateMonitor({ home, offline: true });
await serve(createBridge(file, async url => {
  appendFileSync(join(home, 'launches'), url.href + '\n', { mode: 0o600 });
}), async () => file.read() ? updates.notice() : undefined);
