import {test} from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';import {createRequire} from 'node:module';
const {rebrandClientAssets}=createRequire(import.meta.url)('./scripts/rebrand-client.cjs');
test('首页标语使用 ZMZAI Code 文案，不修改用户消息',async t=>{
 const root=await mkdtemp(join(tmpdir(),'lectern-headline-'));t.after(()=>rm(root,{recursive:true,force:true}));const p=join(root,'node_modules','@deepseek-ai','dsh-client-ui-conversation');await mkdir(join(p,'src','client'),{recursive:true});await mkdir(join(p,'lib'),{recursive:true});await writeFile(join(p,'src','client','locales.ts'),"export const zh={'hero.headline':'探索未至之境'};");await writeFile(join(p,'lib','client.js'),"const zh={'hero.headline':`探索未至之境`};const userText=`探索未至之境`;");rebrandClientAssets(root,{requireMarkers:false});const out=await readFile(join(p,'lib','client.js'),'utf8');assert.match(out,/'hero.headline':"让想法落地"/);assert.match(out,/const userText=`探索未至之境`/);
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
  const { buildLecternTheme } = await import('./lectern-theme.mjs');
  const root = await mkdtemp(join(tmpdir(), 'zmzai-web-brand-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const relative = join('node_modules', '@deepseek-ai', 'dsh-web-frontend', 'dist');
  const dist = join(root, relative);
  await mkdir(dist, { recursive: true });
  for (const name of ['index.html', 'manifest.webmanifest']) {
    await cp(new URL('./' + relative + '/' + name, import.meta.url), join(dist, name));
  }
  rebrandClientAssets(root, { requireMarkers: false });
  const html = await readFile(join(dist, 'index.html'), 'utf8');
  assert.match(html, /<title>ZMZAI Code<\/title>/);
  assert.match(html, /rel="stylesheet" href="\.\/zmzai-theme\.css"/);
  assert.equal(await readFile(join(dist, 'zmzai-theme.css'), 'utf8'), buildLecternTheme());
  assert.match(html, /rel="icon" type="image\/png" href="\.\/zmzai-icon\.png"/);
  assert.deepEqual(await readFile(join(dist, 'zmzai-icon.png')), await readFile(new URL('./assets/icon-mac.png', import.meta.url)));
  const manifest = JSON.parse(await readFile(join(dist, 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.name, 'ZMZAI Code');
  assert.ok(manifest.icons.some(icon => icon.src === './zmzai-icon.png' && icon.sizes === '1024x1024'));
});
