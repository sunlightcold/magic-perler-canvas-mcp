import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import ts from 'typescript';

const root = process.cwd();
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const runtime = new Set(Object.keys(pkg.dependencies));
const development = new Set([...runtime, ...Object.keys(pkg.devDependencies)]);
const errors = [];
let files = 0;
for (const group of ['src', 'scripts', 'test']) {
  for (const path of readdirSync(group, { recursive: true })) {
    if (!/\.(mts|ts|mjs)$/.test(path)) continue;
    const name = group + '/' + path;
    const text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(name));
    if (text.includes('\r') || !text.endsWith('\n') || /[ \t]+$/m.test(text)) errors.push(name + ' 请使用 LF 并删除行尾空白');
    if (path.endsWith('.mjs')) execFileSync(process.execPath, ['--check', name]);
    const info = ts.preProcessFile(text, true, true);
    for (const { fileName: spec } of info.importedFiles) {
      if (isBuiltin(spec)) continue;
      if (!spec.startsWith('.')) {
        const dependency = spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/');
        if (!(group === 'src' ? runtime : development).has(dependency)) {
          errors.push(name + ' 未声明依赖 ' + spec);
        }
        continue;
      }
      const local = relative(root, resolve(dirname(name), spec)).split(sep).join('/');
      if (isAbsolute(local) || local.startsWith('../') || local === '..' ||
          (group === 'src' && !local.startsWith('src/') && local !== 'package.json')) {
        errors.push(name + ' 不允许跨仓或引入非运行时模块 ' + spec);
      }
    }
    files++;
  }
}
if (errors.length) throw Error(errors.join('\n'));
console.log('源码检查通过，共 ' + files + ' 个文件。');
