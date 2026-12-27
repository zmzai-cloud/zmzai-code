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
 assert.ok(result.replacements>=3);assert.match(output,/执行前请核对工作区和权限/);assert.match(output,/请重启 ZMZAI Code/);assert.match(output,/@deepseek-ai\/dsh-widget/);assert.match(output,/DeepSeek 模型/);assert.match(output,/const userText=`请重启 DSH。`/);assert.doesNotMatch(output,/\$DSH_HOME/);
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
const { handoffDraft, installLightHandoff } = createRequire(import.meta.url)('./scripts/light-handoff.cjs');

test('轻量续接脱敏标题和历史里的链接、认证信息和常见密钥', () => {
  const data = {source:{kind:'user'},content:[{type:'text',text:
    'Bearer hidden1 OPENAI_API_KEY=hidden2 https://example.test/?token=hidden3 sk-hidden4444 "password":"hidden 5"'}]};
  const draft = handoffDraft('id','key=hidden0',[{event:{type:'user/message',surfaceOp:'append',data}}]);
  assert.doesNotMatch(draft,/hidden|example.test/);
});

test('轻量续接合并重复点击；草稿冲突时不覆盖、不跳转，可重试', async () => {
  const source = value => ({getSnapshot:()=>value});
  const calls = [];
  const sessions = {
    list:source({byId:{old:{blank:false}}}),
    create: async opts => { calls.push(opts); return 'new'; },
    using: async (id,opts,fn) => fn({binding:{sessionId:id}}),
  };
  const services = {
    sessions, 'remote.session':{events:async () => ({ok:true,value:{records:[]}})},
    conversation:{input:{requestDraftInitialization(binding,opts){
      calls.push([binding.sessionId,opts.whenDraftExists]); return 'preserved';
    }}},
  };
  let menu;
  installLightHandoff({
    get:key=>services[key],workspaces:{list:source({items:[{workspaceId:'project',sessionIds:['old']}]})},
    remoteAccess:{source:()=>source(true)},layout:{beginNavigation:()=>new AbortController().signal},
    locale:{bind:()=>()=> '分叉会话'},effect:fn=>fn(),contextMenus:{register:value=>{menu=value;}},
  },{openSession:()=>calls.push('open')},notice=>calls.push(notice.kind),handoffDraft);
  const [{run}] = menu.resolve({sessionId:'old'});
  await Promise.all([run(),run()]);
  assert.deepEqual(calls,[{workspaceId:'project'},['new','keep'],'createFailed']);
  await run();
  assert.equal(calls.length,6);
});

test('轻量续接仅提取有限可见文本、文件名和待办，不包含图片、工具输出或推理', () => {
  const text = text => ({type:'text',text});
  const entry = (type,data) => ({event:{type,data,surfaceOp:'append'}});
  const call = (name,args) => entry('tool/call',{name,arguments:JSON.stringify(args)});
  const records = [
    entry('user/message',{source:{kind:'context'},content:[text('内部提示')]}),
    entry('user/message',{source:{kind:'user'},content:[text('修正标题。不要部署'),{type:'image',data:'图片原始数据'}]}),
    entry('assistant/message',{message:{content:[{type:'reasoning',text:'隐藏推理'},text('已修正。测试通过。')]}}),
    call('apply_patch',{input:'*** Begin Patch\n*** Update File: src/app.ts\n+文件内容'}),
    call('edit',{file_path:'src/title.ts',new_string:'文件内容'}),
    call('todo_write',{todos:[{content:'标题修复',status:'completed'},{content:'回归检查',status:'in_progress'}]}),
    entry('tool/result',{output:'工具输出'}),
    entry('user/message',{source:{kind:'user'},content:[text('data:image/png;base64,私有图像\n'+'长'.repeat(100000))]}),
  ];
  const draft = handoffDraft('session-01','改标题',records);
  for (const part of ['原会话：改标题 · session-01','目标：修正标题','约束：不要部署','进展：标题修复','涉及文件：src/app.ts、src/title.ts','验证：测试通过','待办：回归检查']) assert.ok(draft.includes(part),part);
  assert.doesNotMatch(draft,/内部提示|图片原始数据|隐藏推理|文件内容|工具输出|私有图像|base64/);
  assert.ok(draft.length < 3200);
  assert.match(handoffDraft('id','图片会话',[]),/目标：待补充/);
});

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
  for (const unit of ['brand-official', 'chat', 'tool', 'model-selection', 'workspace', 'approval', 'conversation', 'settings-account', 'settings-models', 'settings-general']) {
    const name = 'dsh-client-ui-' + unit;
    const src = await readFile(new URL('./node_modules/@deepseek-ai/' + name + '/lib/client.js', import.meta.url), 'utf8');
    const output = customizeWorkbench(name, src);
    assert.doesNotThrow(() => new Script(output));
    assert.equal(customizeWorkbench(name, output), output);
    assert.throws(() => customizeWorkbench(name, 'const upstreamChanged=true'), /接口发生变化|版本栏/);
    if (unit === 'settings-general') assert.ok(output.includes('t(`general.currentVersion`,{version:`' + pkg.version + '`})'));
    if (unit === 'chat') {
      assert.equal(output.split('"data-zm-waiting":pending').length, 2);
      assert.ok(output.includes('useSessionStatus(s=>s.get(sessionId)?.pendingInteraction?.kind)'));
    }
    if (unit === 'settings-general') {
      assert.equal(output.split('function useZMSettingsNav(').length, 2);
      assert.ok(output.includes('zmNav((row,onSelect)=>'));
    }
    if (unit === 'workspace') {
      assert.equal(output.split('zmzai-code:light-handoff').length,2);
      assert.ok(output.includes('轻量续接'));
      assert.ok(output.includes('actions.forkSession(target.sessionId)'));
    }
    if (unit === 'approval') {
      assert.ok(output.includes('const zhColon=reason.indexOf(`：`)'));
      assert.ok(output.includes('title,description,'));
    }
    if (unit === 'settings-models') {
      assert.equal(output.split('function zmWelcome(').length, 2);
      assert.equal(output.split('"data-zm-welcome":true').length, 2);
      assert.ok(output.includes('onClick:onAcknowledge'));
      assert.ok(output.includes('isRelay=row.entry.provider===`zmzai-relay`'));
      assert.ok(!output.includes('id:`deepseek-official`'));
    }
    if (unit === 'settings-account') {
      assert.ok(output.includes('https://github.com/zmzai-cloud/zmzai-code'));
      assert.ok(output.includes('noopener,noreferrer'));
      assert.ok(!output.includes('id:`signin`'));
      assert.ok(output.includes('id:`signout`'));
    }
    if (unit === 'brand-official') {
      assert.ok(!output.includes('id:`pixel-whale`'));
      assert.ok(output.includes('sidebar.brand.mark'));
    }
    if (unit === 'conversation') {
      assert.ok(output.includes('hero&&(props.variant===`embedded`||props.headline!==void 0)'));
      assert.ok(output.includes('running&&steeringAvailable&&!primaryStops'));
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
