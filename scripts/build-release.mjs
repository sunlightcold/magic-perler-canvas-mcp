import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { globSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { dirname, join } from 'node:path';

const read = path => readFileSync(path, 'utf8');
const digest = text => createHash('sha256').update(text).digest('hex');
const pkg = JSON.parse(read('package.json'));
const asset = pkg.name + '-' + pkg.version + '.mjs';
const dir = 'dist/release';

// Release assets must run on an empty machine with Node alone, including ws without native addons.
const bundle = await build({
  entryPoints: ['src/cli.mts'], platform: 'node', target: 'node22', format: 'esm', bundle: true,
  outfile: join(dir, asset), write: false, metafile: true, legalComments: 'inline', minifyWhitespace: true,
  banner: { js: 'import {createRequire as createNodeRequire} from "node:module";const require=createNodeRequire(import.meta.url);' },
  define: { 'process.env.WS_NO_BUFFER_UTIL': '"1"', 'process.env.WS_NO_UTF_8_VALIDATE': '"1"' },
});
const [output] = Object.values(bundle.metafile.outputs);
if (bundle.outputFiles.length !== 1 || output.imports.some(item => !isBuiltin(item.path))) {
  throw Error('发布产物含外部依赖或额外文件');
}

const dependencies = new Set();
for (const rawPath of Object.keys(bundle.metafile.inputs)) {
  const path = rawPath.replaceAll('\\', '/');
  if (path === 'package.json' || path.startsWith('src/')) continue;
  if (!path.startsWith('node_modules/')) throw Error('意外的发布输入 ' + path);
  const name = path.split('node_modules/').at(-1);
  const key = name.split('/').slice(0, name.startsWith('@') ? 2 : 1).join('/');
  if (!['@modelcontextprotocol/core', '@modelcontextprotocol/server', '@opentelemetry/api', 'ws', 'zod'].includes(key)) {
    throw Error('请先审核新增运行时依赖 ' + key);
  }
  dependencies.add(path.slice(0, path.length - name.length) + key);
}

const notices = [...dependencies].sort().map(path => {
  const dep = JSON.parse(read(join(path, 'package.json')));
  const licenses = readdirSync(path).filter(file => /^(LICENSE|COPYING|NOTICE)(\..+)?$/i.test(file)).sort();
  if (!licenses.length) throw Error('未找到第三方许可 ' + path);
  const docs = licenses.map(file => read(join(path, file)).replaceAll('\r\n', '\n'));
  return dep.name + ' ' + dep.version + ' ' + dep.license + '\n' + docs.join('\n');
}).join('\n\n');
const script = '// 幻彩拼豆画布 MCP ' + pkg.version + '\n' + bundle.outputFiles[0].text +
  '\n// Third-party notices\n' + notices.split('\n').map(s => '// ' + s.trimEnd()).join('\n') + '\n';
const skillFiles = [];
function skillFile(path) {
  const body = read(path);
  skillFiles.push([path, body]);
  return { path, sha256: digest(body) };
}
const skills = Object.fromEntries(Object.entries(pkg.canvasSkills).map(([kind, name]) => {
  const root = 'skills/' + name + '/';
  const entry = skillFile(root + 'SKILL.md');
  const folder = root + 'references/';
  const references = globSync('*.md', { cwd: folder }).sort().map(file => skillFile(folder + file));
  return [kind, { name, ...entry, references }];
}));
const manifest = JSON.stringify({
  name: pkg.name, version: pkg.version, tag: 'v' + pkg.version, transport: 'stdio',
  asset, sha256: digest(script), node: pkg.engines.node, command: 'node', args: ['<verified-absolute-path>', 'serve'],
  canvasCompatibility: pkg.canvasCompatibility, skills,
  serverName: 'perler_canvas', requiresUserPairing: false,
  tools: ['canvas_connect', 'canvas_create', 'canvas_inspect', 'canvas_palette', 'canvas_read', 'canvas_render',
    'canvas_layer', 'canvas_draw', 'canvas_read_3d', 'canvas_render_3d', 'canvas_draw_3d', 'canvas_model_3d', 'canvas_commit', 'canvas_history', 'canvas_result'],
}, null, 2) + '\n';
const files = [
  [asset, script],
  ['THIRD-PARTY-NOTICES.txt', notices],
  ['install.json', manifest],
  ['INSTALL.md', read('INSTALL.md')],
  ['INSTALL.en.md', read('INSTALL.en.md')],
  ['red-bot.json', read('examples/red-bot.json')],
  ...skillFiles,
];
for (const [name, body] of files) {
  const file = join(dir, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, body);
}
writeFileSync(join(dir, 'SHA256SUMS'), files.map(([name, body]) => digest(body) + '  ' + name + '\n').join(''));
if (process.argv.includes('--update-manifest')) writeFileSync('install.json', manifest);
console.log(asset, digest(script));
