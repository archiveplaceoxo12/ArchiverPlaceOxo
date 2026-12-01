import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve('node_modules');
let patched = 0;

function scanModules(directory) {
  if (!fs.existsSync(directory)) return;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const full = path.join(directory, entry.name);
    if (entry.name === 'iconv-lite') {
      const packageFile = path.join(full, 'package.json');
      if (fs.existsSync(packageFile)) {
        try {
          const pkg = JSON.parse(fs.readFileSync(packageFile, 'utf8'));
          if (pkg.browser && typeof pkg.browser === 'object') {
            const hadStreams = Object.prototype.hasOwnProperty.call(pkg.browser, './lib/streams');
            const hadExtend = Object.prototype.hasOwnProperty.call(pkg.browser, './lib/extend-node');
            if (hadStreams || hadExtend) {
              delete pkg.browser['./lib/streams'];
              delete pkg.browser['./lib/extend-node'];
              if (Object.keys(pkg.browser).length === 0) delete pkg.browser;
              fs.writeFileSync(packageFile, JSON.stringify(pkg, null, 2) + '\n');
              patched += 1;
            }
          }
        } catch (error) {
          throw new Error('Could not patch iconv-lite package metadata: ' + String(error));
        }
      }
    }
    if (entry.name === 'node_modules') {
      scanModules(full);
    } else if (entry.name.startsWith('@')) {
      scanModules(full);
    }
  }
}

scanModules(root);
console.log(patched > 0
  ? 'Patched iconv-lite browser metadata for Cloudflare Workers.'
  : 'No iconv-lite browser metadata patch was needed.');
