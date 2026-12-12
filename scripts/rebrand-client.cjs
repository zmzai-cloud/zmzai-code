const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { buildLecternTheme } = require('../lectern-theme.mjs');

function brandWebEntry(dist) {
  const entry = path.join(dist, 'index.html');
  const stylesheet = '<link rel="stylesheet" href="./zmzai-theme.css">';
  let html = fs.readFileSync(entry, 'utf8');
  if (!html.includes('</head>')) throw Error('Web 入口缺少 head，无法加载品牌主题');
  if (!html.includes(stylesheet)) html = html.replace('</head>', stylesheet + '\n  </head>');
  html = html.replace(/<title>[^<]*<\/title>/, '<title>ZMZAI Code</title>')
    .replace(/(<meta name="apple-mobile-web-app-title" content=")[^"]+/, '$1ZMZAI Code')
    .replace(/(<link rel="apple-touch-icon" href=")[^"]+/, '$1./zmzai-icon.png')
    .replace(/(<link rel="icon") type="image\/svg\+xml" href="\.\/favicon(?:-dark)?\.svg"/g,
      '$1 type="image/png" href="./zmzai-icon.png"');
  fs.writeFileSync(entry, html);
  fs.writeFileSync(path.join(dist, 'zmzai-theme.css'), buildLecternTheme());
  fs.copyFileSync(path.join(__dirname, '../assets/icon-mac.png'), path.join(dist, 'zmzai-icon.png'));
  const manifestFile = path.join(dist, 'manifest.webmanifest');
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  manifest.name = manifest.short_name = 'ZMZAI Code';
  manifest.icons = [{ src: './zmzai-icon.png', sizes: '1024x1024', type: 'image/png', purpose: 'any maskable' }];
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
}

function brandedText(value) {
  if (/^@deepseek-ai\//i.test(value)) return value;
  const chinese = /[\u3400-\u9fff]/.test(value);
  return value
    .replace(/\$DSH_HOME\/\.env/g, chinese ? '应用数据目录中的 .env' : 'the .env file in the application data directory')
    .replace(/\bdsh-doc\b/gi, chinese ? '内置文档指南' : 'the built-in documentation guide')
    .replace(/\bdsh web\b/gi, 'ZMZAI Code Web')
    .replace(/DeepSeek Harness/g, 'ZMZAI Code')
    .replace(/\bDSH\b/g, 'ZMZAI Code');
}
function walkFiles(dir, predicate, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const name = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(name, predicate, out);
    else if (entry.isFile() && predicate(name)) out.push(name);
  }
  return out;
}
function stringsIn(source, file, visit) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : file.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS);
  function valueStrings(node, key) {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) { visit(key, node.text, node); return; }
    if (ts.isPropertyAssignment(node)) return;
    ts.forEachChild(node, child => valueStrings(child, key));
  }
  function walk(node) {
    if (ts.isPropertyAssignment(node)) {
      const key = node.name && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) ? node.name.text : undefined;
      if (key) valueStrings(node.initializer, key);
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'productTitle' && node.initializer && (ts.isStringLiteral(node.initializer) || ts.isNoSubstitutionTemplateLiteral(node.initializer))) visit('__productTitle', node.initializer.text, node.initializer);
    ts.forEachChild(node, walk);
  }
  walk(tree);
}
function rebrandClientAssets(root, { requireMarkers = true } = {}) {
  const scope = path.join(root, 'node_modules', '@deepseek-ai');
  if (!fs.existsSync(scope)) throw Error('未找到运行时组件');
  const replacements = new Map();
  const activePackages = new Set();
  const packages = fs.readdirSync(scope).filter(name => name.startsWith('dsh-'));
  replacements.set('__productTitle\u0000DeepSeek Harness', 'ZMZAI Code');
  replacements.set('message\u0000The DSH process exited before this turn finished.', 'The ZMZAI Code process exited before this turn finished.');
  for (const name of ['dsh-client-ui-layout', 'dsh-client-ui-chat']) if (packages.includes(name)) activePackages.add(name);
  for (const name of packages) {
    const src = path.join(scope, name, 'src');
    const locales = walkFiles(src, file => /(?:locale|locales|i18n)[^/]*\.(?:ts|tsx)$/.test(path.basename(file)) || /\/locales?\/[^/]+\.(?:ts|tsx)$/.test(file));
    for (const file of locales) stringsIn(fs.readFileSync(file, 'utf8'), file, (key, value) => {
      let next = brandedText(value);
      if (key === 'welcomeBody' && /DeepSeek Harness/.test(value) && /[\u3400-\u9fff]/.test(value)) next = 'ZMZAI Code 当前仍处于测试阶段，功能和插件接口会持续完善。请根据任务需要选择权限，并留意重要操作的结果。';
      if (key === 'hero.headline' && value === '探索未至之境') next = '让想法落地';
      if (key === 'hero.preview' && value === '预览版') next = '测试版';
      if (key === 'hero.preview' && value === 'Preview') next = 'Beta';
      if (next !== value) { replacements.set(`${key}\u0000${value}`, next); activePackages.add(name); }
    });
  }
  let count = 0; const markers = new Set();
  for (const name of packages) {
    const files = walkFiles(path.join(scope, name, 'locale'), file => file.endsWith('.json'));
    for (const file of files) {
      let data; try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { throw Error(`插件本地化文件无效：${file}`); }
      let changed = false;
      function localize(value) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) return;
        for (const [key, entry] of Object.entries(value)) {
          if ((key === 'title' || key === 'description') && typeof entry === 'string') {
            const chinese = /[\u3400-\u9fff]/.test(entry);
            const next = brandedText(entry).replace(/(?:@deepseek-ai\/)?\bdsh-[a-z0-9-]+\b/gi, chinese ? '内置组件' : 'built-in component');
            if (next !== entry) { value[key] = next; changed = true; count++; }
          } else localize(entry);
        }
      }
      localize(data);
      if (changed) fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
    }
  }
  for (const name of activePackages) {
    const files = walkFiles(path.join(scope, name, 'lib'), file => /(?:^|\/)client(?:\.[^/]*)?\.js$/.test(file));
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8'), edits = [];
      stringsIn(content, file, (key, value, node) => {
        const next = replacements.get(`${key}\u0000${value}`);
        if (next === undefined) return;
        edits.push({ start: node.getStart(), end: node.end, text: JSON.stringify(next) }); markers.add(key);
      });
      if (!edits.length) continue;
      let output = content;
      for (const edit of edits.sort((a,b) => b.start-a.start)) output = output.slice(0,edit.start)+edit.text+output.slice(edit.end);
      fs.writeFileSync(file, output); count += edits.length;
    }
  }
  if (requireMarkers && (!markers.has('welcomeBody') || !markers.has('hero.preview'))) throw Error('品牌文案校验失败：上游版本或打包内容发生变化');
  if (requireMarkers || packages.includes('dsh-web-frontend')) brandWebEntry(path.join(scope, 'dsh-web-frontend', 'dist'));
  return { replacements: count, markers: [...markers] };
}
module.exports = { brandedText, rebrandClientAssets };
