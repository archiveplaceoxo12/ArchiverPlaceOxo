import fs from 'node:fs';
import path from 'node:path';

let patched = 0;

function patchPackage(packageDir) {
  const packageFile = path.join(packageDir, 'package.json');
  if (!fs.existsSync(packageFile)) return;
  const pkg = JSON.parse(fs.readFileSync(packageFile, 'utf8'));
  if (!pkg.browser || typeof pkg.browser !== 'object') return;

  const needsPatch =
    Object.prototype.hasOwnProperty.call(pkg.browser, './lib/streams') ||
    Object.prototype.hasOwnProperty.call(pkg.browser, './lib/extend-node');

  if (!needsPatch) return;

  delete pkg.browser['./lib/streams'];
  delete pkg.browser['./lib/extend-node'];
  if (Object.keys(pkg.browser).length === 0) delete pkg.browser;

  fs.writeFileSync(packageFile, JSON.stringify(pkg, null, 2) + '\n');
  patched += 1;
}

function scanNodeModules(nodeModulesDir) {
  if (!fs.existsSync(nodeModulesDir)) return;

  for (const entry of fs.readdirSync(nodeModulesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const entryPath = path.join(nodeModulesDir, entry.name);

    if (entry.name.startsWith('@')) {
      for (const scoped of fs.readdirSync(entryPath, { withFileTypes: true })) {
        if (!scoped.isDirectory()) continue;
        const packageDir = path.join(entryPath, scoped.name);
        if (scoped.name === 'iconv-lite') patchPackage(packageDir);
        scanNodeModules(path.join(packageDir, 'node_modules'));
      }
      continue;
    }

    if (entry.name === 'iconv-lite') patchPackage(entryPath);
    scanNodeModules(path.join(entryPath, 'node_modules'));
  }
}

scanNodeModules(path.resolve('node_modules'));
console.log(patched > 0
  ? 'Patched ' + patched + ' iconv-lite package(s) for Cloudflare Workers.'
  : 'No iconv-lite browser metadata patch was needed.');
