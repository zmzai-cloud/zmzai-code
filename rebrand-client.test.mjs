import {test} from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';import {createRequire} from 'node:module';
const {rebrandClientAssets}=createRequire(import.meta.url)('./scripts/rebrand-client.cjs');
test('首页标语使用 ZMZAI Code 文案，不修改用户消息',async t=>{
 const root=await mkdtemp(join(tmpdir(),'lectern-headline-'));t.after(()=>rm(root,{recursive:true,force:true}));const p=join(root,'node_modules','@deepseek-ai','dsh-client-ui-conversation');await mkdir(join(p,'src','client'),{recursive:true});await mkdir(join(p,'lib'),{recursive:true});await writeFile(join(p,'src','client','locales.ts'),"export const zh={'hero.headline':'探索未至之境'};");await writeFile(join(p,'lib','client.js'),"const zh={'hero.headline':`探索未至之境`};const userText=`探索未至之境`;");rebrandClientAssets(root,{requireMarkers:false});const out=await readFile(join(p,'lib','client.js'),'utf8');assert.match(out,/'hero.headline':"今天改点什么？"/);assert.match(out,/const userText=`探索未至之境`/);
});
test('只重写产品内置翻译，不改代码标识、模型名或用户内容',async t=>{
 const root=await mkdtemp(join(tmpdir(),'lectern-brand-'));t.after(()=>rm(root,{recursive:true,force:true}));const p=join(root,'node_modules','@deepseek-ai','dsh-example');await mkdir(join(p,'src','client'),{recursive:true});await mkdir(join(p,'lib'),{recursive:true});
 const source="export const zh = { welcomeBody: 'DeepSeek Harness 目前处于预览阶段。', label: '请重启 DSH。', model: 'DeepSeek 模型', id: '@deepseek-ai/dsh-widget', path: '依次为 $DSH_HOME/.env。' };";
 const compiled='const locale={welcomeBody:`DeepSeek Harness 目前处于预览阶段。`,label:`请重启 DSH。`,model:`DeepSeek 模型`,id:`@deepseek-ai/dsh-widget`,path:`依次为 $DSH_HOME/.env。`};const userText=`请重启 DSH。`;' ;
 await writeFile(join(p,'src','client','locales.ts'),source);await writeFile(join(p,'lib','client.js'),compiled);const result=rebrandClientAssets(root,{requireMarkers:false});const output=await readFile(join(p,'lib','client.js'),'utf8');
 assert.ok(result.replacements>=3);assert.match(output,/ZMZAI Code 当前仍处于测试阶段/);assert.match(output,/请重启 ZMZAI Code/);assert.match(output,/@deepseek-ai\/dsh-widget/);assert.match(output,/DeepSeek 模型/);assert.match(output,/const userText=`请重启 DSH。`/);assert.doesNotMatch(output,/\$DSH_HOME/);
});
test('内置插件的本地化显示文案同步去品牌，保留包标识',async t=>{
 const root=await mkdtemp(join(tmpdir(),'lectern-brand-json-'));t.after(()=>rm(root,{recursive:true,force:true}));const p=join(root,'node_modules','@deepseek-ai','dsh-fixture');await mkdir(join(p,'locale'),{recursive:true});const file=join(p,'locale','zh.json');await writeFile(file,JSON.stringify({title:'DSH 插件',description:'随 DeepSeek Harness 提供',package:'@deepseek-ai/dsh-fixture',model:'DeepSeek V4'}));rebrandClientAssets(root,{requireMarkers:false});const v=JSON.parse(await readFile(file,'utf8'));assert.equal(v.title,'ZMZAI Code 插件');assert.equal(v.description,'随 ZMZAI Code 提供');assert.equal(v.package,'@deepseek-ai/dsh-fixture');assert.equal(v.model,'DeepSeek V4');
});
test('处理嵌套语言文件、指南段落和窗口标题，保留用户消息',async t=>{
 const root=await mkdtemp(join(tmpdir(),'lectern-brand-nested-'));t.after(()=>rm(root,{recursive:true,force:true}));const scope=join(root,'node_modules','@deepseek-ai');const p=join(scope,'dsh-fixture');await mkdir(join(p,'src','client','locales'),{recursive:true});await mkdir(join(p,'lib'),{recursive:true});await writeFile(join(p,'src','client','locales','onboarding.ts'),"export const zh={onboardingBrand:'DeepSeek Harness', guide:['关于 DSH 的指南','保持原样'].join(' ')};");await writeFile(join(p,'lib','client.js'),"const zh={onboardingBrand:`DeepSeek Harness`,guide:[`关于 DSH 的指南`,`保持原样`].join(' ')};const userText=`关于 DSH 的指南`;");const layout=join(scope,'dsh-client-ui-layout','lib');await mkdir(layout,{recursive:true});await writeFile(join(layout,'client.js'),'const productTitle=`DeepSeek Harness`;');
 rebrandClientAssets(root,{requireMarkers:false});const output=await readFile(join(p,'lib','client.js'),'utf8');assert.match(output,/onboardingBrand:"ZMZAI Code"/);assert.match(output,/关于 ZMZAI Code 的指南/);assert.match(output,/const userText=`关于 DSH 的指南`/);assert.match(await readFile(join(layout,'client.js'),'utf8'),/productTitle="ZMZAI Code"/);
});

test('普通浏览器的打包入口加载共享品牌主题和图标', async t => {
  const { cp } = await import('node:fs/promises');
  const { buildZMZAITheme } = await import('./zmzai-theme.mjs');
  const root = await mkdtemp(join(tmpdir(), 'zmzai-web-brand-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const relative = join('node_modules', '@deepseek-ai', 'dsh-web-frontend', 'dist');
  const dist = join(root, relative);
  await mkdir(dist, { recursive: true });
  for (const name of ['index.html', 'manifest.webmanifest']) {
    await cp(new URL('./' + relative + '/' + name, import.meta.url), join(dist, name));
  }
  rebrandClientAssets(root, { requireMarkers: false });
  rebrandClientAssets(root, { requireMarkers: false });
  const html = await readFile(join(dist, 'index.html'), 'utf8');
  assert.equal(html.split('zmzai-starters.js').length, 2);
  assert.deepEqual(await readFile(join(dist, 'zmzai-starters.js')), await readFile(new URL('./scripts/task-starters.js', import.meta.url)));
  assert.match(html, /<title>ZMZAI Code<\/title>/);
  assert.match(html, /rel="stylesheet" href="\.\/zmzai-theme\.css"/);
  assert.equal(await readFile(join(dist, 'zmzai-theme.css'), 'utf8'), buildZMZAITheme());
  assert.match(html, /rel="icon" type="image\/png" href="\.\/zmzai-icon\.png"/);
  assert.deepEqual(await readFile(join(dist, 'zmzai-icon.png')), await readFile(new URL('./assets/icon-mac.png', import.meta.url)));
  const manifest = JSON.parse(await readFile(join(dist, 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.name, 'ZMZAI Code');
  assert.ok(manifest.icons.some(icon => icon.src === './zmzai-icon.png' && icon.sizes === '1024x1024'));
});

const { customizeWorkbench, effortName, commandSummary } = createRequire(import.meta.url)('./scripts/rebrand-client.cjs');

test('推理强度只在中文模式翻译已知等级，自定义等级及模型标识保持不变', () => {
  for (const [key, text] of Object.entries({ minimal: '最小', low: '低', medium: '中', high: '高', xhigh: '极高' })) {
    assert.equal(effortName(key, key, true), text);
    assert.equal(effortName(key, key, false), key);
  }
  assert.equal(effortName('custom', 'my-model', true), 'my-model');
  assert.equal(effortName('constructor', 'my-model', true), 'my-model');
});

test('仅依据实际前台 Node 测试命令的完整终端汇总展示各项测试结果', () => {
  const ok = {
    command: 'node --test task.test.mjs', exitCode: 0,
    output: 'ℹ tests 3\nℹ suites 0\nℹ pass 3\nℹ fail 0\nℹ cancelled 0\nℹ skipped 0\nℹ todo 0\nℹ duration_ms 99.1\n',
  };
  assert.equal(commandSummary(ok, 'ok'), '通过 3/3');
  const tap = ok.output.replaceAll('ℹ', '#').replaceAll('\n', '\r\n');
  assert.equal(commandSummary({ ...ok, output: tap }, 'ok'), '通过 3/3');
  assert.equal(commandSummary({ ...ok, output: tap.replaceAll('3', '0') }, 'ok'), '未发现测试');
  const failure = tap.replace('pass 3', 'pass 1').replace('fail 0', 'fail 1').replace('skipped 0', 'skipped 1');
  assert.equal(commandSummary({ ...ok, output: failure, exitCode: 1 }, 'error'), '通过 1/3 · 失败 1 · 跳过或待办 1');
  assert.equal(commandSummary({ ...ok, output: tap.replace('pass 3', 'pass 1') }, 'ok'), '退出码 0');
  for (const command of ['echo "通过 3/3"', 'node --test; echo ok', 'node --test || true', 'cat log.txt']) {
    assert.equal(commandSummary({ ...ok, command }, 'ok'), '退出码 0');
  }
  assert.equal(commandSummary({ ...ok, output: '通过 3/3' }, 'ok'), '退出码 0');
  assert.equal(commandSummary({ ...ok, output: tap + '… truncated' }, 'ok'), '退出码 0');
  for (const overrides of [{ running: true }, { background: true }, { signal: 'SIGTERM' }, { exitCode: null }]) {
    assert.equal(commandSummary({ ...ok, ...overrides }, 'ok'), null);
  }
  assert.equal(commandSummary(ok, 'stopped'), null);
  assert.equal(commandSummary(ok, 'running'), null);
});

test('构建时校验真实客户端的集成点，重复执行仍可解析，版本与应用一致', async () => {
  const { Script } = await import('node:vm');
  const pkg = JSON.parse(await readFile(new URL('./package.json', import.meta.url), 'utf8'));
  for (const unit of ['chat', 'tool', 'model-selection', 'approval', 'conversation', 'settings-account', 'settings-models', 'settings-general']) {
    const name = 'dsh-client-ui-' + unit;
    const src = await readFile(new URL('./node_modules/@deepseek-ai/' + name + '/lib/client.js', import.meta.url), 'utf8');
    const output = customizeWorkbench(name, src);
    assert.doesNotThrow(() => new Script(output));
    assert.equal(customizeWorkbench(name, output), output);
    assert.throws(() => customizeWorkbench(name, 'const upstreamChanged=true'), /接口发生变化|版本栏/);
    if (unit === 'settings-general') assert.ok(output.includes('t(`general.currentVersion`,{version:`' + pkg.version + '`})'));
    if (unit === 'approval') {
      // The escalation title splits into a short headline plus description, and
      // both wrap long unbreakable justification tokens instead of clipping.
      assert.ok(output.includes('const zhColon=reason.indexOf(`：`)'));
      assert.ok(output.includes('title,description,'));
      assert.ok((output.match(/overflow-wrap:anywhere/g) || []).length >= 2);
    }
    if (unit === 'settings-models') {
      assert.ok(output.includes('isRelay=row.entry.provider===`zmzai-relay`'));
      assert.ok(!output.includes('id:`deepseek-official`'));
    }
    if (unit === 'settings-account') {
      assert.ok(output.includes('https://github.com/zmzai-cloud/zmzai-code'));
      assert.ok(output.includes('noopener,noreferrer'));
      assert.ok(!output.includes('id:`signin`'));
      assert.ok(output.includes('id:`signout`'));
    }
    if (unit === 'conversation') {
      assert.ok(output.includes('running&&!primaryStops&&(continuable||subagent===null)'));
      // Idle sessions must not keep announcing an in_progress todo row:
      // the dock feeds the turn's running flag, and every helper folds
      // in_progress back to pending while no turn is running.
      assert.ok(output.includes('running:useSession(s=>s.running),t})}'));
      assert.ok(output.includes('return running?`ongoing`:`idle`;'));
      assert.ok(output.includes('return running?t(`todo.status.inProgress`):t(`todo.status.pending`);'));
      assert.ok(output.includes('const active=running?todos.filter(item=>item.status===`in_progress`).length:0;'));
    }
    if (unit === 'tool') assert.ok(output.includes('data-command-summary'));
    if (unit === 'chat') assert.ok(output.includes('data-zmzai-mark'));
  }
});

test('本地化运行进度、重试提示和模型介绍，同时保留传入消息和翻译中的占位符', async t => {
  const root = await mkdtemp(join(tmpdir(), 'zmzai-copy-'));
  t.after(() => rm(root, {recursive:true, force:true}));
  const p = join(root, 'node_modules', '@deepseek-ai', 'dsh-fixture');
  await mkdir(join(p, 'src', 'client'), {recursive:true});
  await mkdir(join(p, 'lib'));
  const dict = "const zh={'chat.deepDivingFor':'深度求索中，用时 {duration} ···','message.retry.status':'{label}（{retry}/{maximum}） · {seconds}s',intro:'填入各提供商的 API 密钥即可使用其模型。'};";
  await writeFile(join(p, 'src', 'client', 'locales.ts'), dict);
  await writeFile(join(p, 'lib', 'client.js'), dict + "const ja={'chat.deepDivingFor':'深掘り中 {duration}'};const content='深度求索中，用时 {duration} ···';");
  rebrandClientAssets(root, { requireMarkers:false });
  const output = await readFile(join(p, 'lib', 'client.js'), 'utf8');
  assert.ok(output.includes('正在执行 · {duration}'));
  assert.ok(output.includes('{label}（{retry}/{maximum}） · {seconds} 秒'));
  assert.ok(output.includes('登录后即可使用 ZMZAI Relay 模型'));
  assert.ok(output.includes("'深掘り中 {duration}'"));
  assert.ok(output.includes("const content='深度求索中，用时 {duration} ···';"));
});
