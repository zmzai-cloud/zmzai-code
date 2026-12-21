// Preserve OS-accessible resources while consolidating the application into ASAR.
const fs = require('node:fs');
const path = require('node:path');
const asar = require('@electron/asar');

async function packWindowsApp(resources) {
  const app = path.join(resources, 'app');
  const library = path.join(app, 'node_modules/@deepseek-ai/libreoffice-kit/lib/index.js');
  const original = 'return require.resolve(`${name}/package.json`);';
  const source = fs.readFileSync(library, 'utf8');
  if (source.split(original).length !== 2) throw Error('LibreOffice 引擎路径适配点已改变');
  fs.writeFileSync(library, source.replace(original, `const resolved = require.resolve(\`${'${name}'}/package.json\`);\n\treturn name === '@deepseek-ai/libreoffice-kit-win32-x64' ? resolved.replace('.asar' + sep, '.asar.unpacked' + sep) : resolved;`));
  await asar.createPackageWithOptions(app, path.join(resources, 'app.asar'), {
    unpack: '**/*.{node,dll,exe}', unpackDir: '**/libreoffice-kit-win32-x64',
  });
  const saved = path.join(resources, 'app-source');
  fs.renameSync(app, saved);
  fs.mkdirSync(app);
  // Older updaters inspect package.json; electron-builder validates this entry.
  for (const name of ['package.json', 'desktop.mjs']) fs.copyFileSync(path.join(saved, name), path.join(app, name));
  for (const name of ['@zmzai/go-bridge', 'ws', 'zod']) {
    const target = path.join(app, 'node_modules', name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.cpSync(path.join(saved, 'node_modules', name), target, { recursive: true });
  }
  fs.rmSync(saved, { recursive: true, force: true });
}
module.exports = { packWindowsApp };
