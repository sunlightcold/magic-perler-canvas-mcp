import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { serve } from '../src/stdio.mts';
import { createBridge } from '../src/bridge.mts';
import { updateMonitor } from '../src/updateMonitor.mts';

// The only test substitution in the helper is OS browser launch. Never open the user's default browser.
const home = process.argv.at(-1)!;
const updates = updateMonitor({ home, offline: true });
await serve(createBridge(home, async url => {
  appendFileSync(join(home, 'launches'), url.href + '\n', { mode: 0o600 });
}, {
  origin: process.env.CANVAS_TEST_ORIGIN, locale: process.env.CANVAS_TEST_LOCALE, port: process.env.CANVAS_TEST_PORT,
}), () => updates.notice());
