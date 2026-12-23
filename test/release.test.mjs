import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { sandbox } from './client.mjs';

// The first three columns list the tool, required inputs and optional/conditional inputs.
function checkToolGuide(file, tools) {
  const text = readFileSync(file, 'utf8');
  const rows = text.split('\n').filter(line => line.startsWith('| `canvas_')).map(line => line.split('|'));
  const fields = cell => [...cell.matchAll(/`(\w+)`/g)].map(match => match[1]).sort();
  assert.deepEqual(rows.flatMap(row => fields(row[1])).sort(), tools.map(tool => tool.name).sort(), file);
  for (const { name, inputSchema } of tools) {
    const row = rows.find(row => fields(row[1])[0] === name);
    const required = inputSchema.required ?? [];
    const optional = Object.keys(inputSchema.properties).filter(key => !required.includes(key));
    assert.deepEqual(fields(row[2]), [...required].sort(), file + ' required inputs for ' + name);
    assert.deepEqual(fields(row[3]), optional.sort(), file + ' optional inputs for ' + name);
  }
  const variants = tools.find(tool => tool.name === 'canvas_draw').inputSchema.properties.ops.items.oneOf;
  const spatial = tools.find(tool => tool.name === 'canvas_draw_3d').inputSchema.properties.ops.items.oneOf;
  for (const variant of spatial) {
    const kind = variant.properties.kind.const;
    assert.ok(text.includes('`' + kind + '`'), file + ' missing 3D operation ' + kind);
  }
  const examples = [...text.matchAll(/```json\n([\s\S]*?)\n```/g)].flatMap(match => JSON.parse(match[1]));
  const kinds = new Set(examples.map(item => item.kind).filter(Boolean));
  assert.deepEqual(kinds, new Set(variants.map(item => item.properties.kind.const)), file + ' drawing examples');
}

test('the verified distribution includes both installation guides without requiring source access', () => {
  const directory = 'dist/release';
  const { asset, skills } = JSON.parse(readFileSync(join(directory, 'install.json')));
  const guides = ['INSTALL.md', 'INSTALL.en.md'];
  const names = [asset, 'install.json', ...guides, 'THIRD-PARTY-NOTICES.txt', 'red-bot.json'];
  for (const [kind, skill] of [['2d', 'draw-perler-pixel-art'], ['3d', 'design-3d-perler']]) {
    const root = 'skills/' + skill + '/';
    const file = relative => {
      const path = root + relative;
      const bytes = readFileSync(path);
      assert.deepEqual(readFileSync(join(directory, path)), bytes, path);
      names.push(path);
      return { path, sha256: createHash('sha256').update(bytes).digest('hex') };
    };
    const entry = file('SKILL.md');
    const source = readFileSync(entry.path, 'utf8');
    assert.ok(source.startsWith('---\nname: ' + skill + '\n'));
    const links = [...source.matchAll(/\]\((references\/[^)]+)\)/g)].map(match => match[1]);
    const references = [...new Set(links)].sort().map(file);
    assert.deepEqual(skills[kind], { name: skill, ...entry, references });
  }
  assert.equal(readFileSync(join(directory,'red-bot.json'),'utf8'), readFileSync('examples/red-bot.json','utf8'));
  const sums = readFileSync(join(directory, 'SHA256SUMS'), 'utf8').trimEnd().split('\n');
  assert.equal(sums.length, names.length);
  for (const name of names) {
    const digest = createHash('sha256').update(readFileSync(join(directory, name))).digest('hex');
    assert.ok(sums.includes(digest + '  ' + name), 'Missing or invalid checksum for ' + name);
  }
  for (const guide of guides) {
    const instructions = readFileSync(join(directory, guide), 'utf8');
    assert.equal(instructions, readFileSync(guide, 'utf8'));
    for (const { name, path } of Object.values(skills)) {
      assert.ok(instructions.includes('](' + path + ')'), guide + ' missing ' + path);
      assert.ok(instructions.includes('`$' + name + '`'), guide + ' missing Codex invocation for ' + name);
    }
    assert.ok(instructions.includes('](' + guides.find(other => other !== guide) + ')'));
    for (const [, link] of instructions.matchAll(/\]\(([^)]+)\)/g)) {
      assert.ok(link.startsWith('https://') || names.includes(link.split('#')[0]), 'Unpackaged local link ' + link);
    }
  }
});

test('verified single file works outside the source checkout without node_modules', async t => {
  const preview = JSON.parse(readFileSync('dist/release/install.json'));
  const published = JSON.parse(readFileSync('install.json'));
  assert.deepEqual(preview, published, 'Review release changes before running npm run prepare:release');
  const site = sandbox();
  t.after(site.remove);
  const folder = join(site.home, '测试目录 with space');
  mkdirSync(folder);
  const entry = join(folder, preview.asset);
  copyFileSync(join('dist/release', preview.asset), entry);
  const bytes = readFileSync(entry);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), preview.sha256);
  assert.doesNotMatch(bytes.toString(), /sourceMappingURL|\/Users\/|\.\.\/src\/|test-host\.mjs/);
  const { client, call, close } = await site.connect({}, entry, { pin: '2026-07-28' });
  t.after(close);
  assert.equal(client.getServerVersion().version, preview.version);
  const { tools } = await client.listTools();
  const names = tools.map(tool => tool.name).sort();
  assert.deepEqual(names, [...preview.tools].sort());
  assert.equal(preview.requiresUserPairing, false);
  for (const file of ['TOOLS.md', 'TOOLS.en.md']) checkToolGuide(file, tools);
  assert.equal((await call('canvas_inspect')).structuredContent.code, 'NOT_CONNECTED');
  assert.equal((await call('canvas_layer', { canvasId: 'other', requestId: 'test', expectedRevision: 1,
    action: 'create' })).structuredContent.code, 'NOT_CONNECTED');
});
