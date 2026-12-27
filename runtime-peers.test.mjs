import {test} from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';import {createRequire} from 'node:module';
const {auditPeerClosure}=createRequire(import.meta.url)('./scripts/runtime-peers.cjs');
test('安装包缺少必需 peer 时阻止签名，允许缺失可选 peer',async t=>{const root=await mkdtemp(join(tmpdir(),'dsh-peers-'));t.after(()=>rm(root,{recursive:true,force:true}));const mod=join(root,'node_modules','foo');await mkdir(mod,{recursive:true});await writeFile(join(mod,'package.json'),JSON.stringify({name:'foo',peerDependencies:{bar:'*',baz:'*'},peerDependenciesMeta:{baz:{optional:true}}}));assert.deepEqual(auditPeerClosure(root),[{owner:'foo',peer:'bar'}]);await mkdir(join(root,'node_modules','bar'));await writeFile(join(root,'node_modules','bar','package.json'),JSON.stringify({name:'bar'}));assert.deepEqual(auditPeerClosure(root),[])});

test('Electron 构建不能遗漏仅由 npm peer 自动安装的 DSH 运行时依赖', () => {
  const { packages } = createRequire(import.meta.url)('./package-lock.json');
  const missing = Object.entries(packages)
    .filter(([key, pkg]) => key.startsWith('node_modules/@deepseek-ai/') && pkg.peer && !pkg.dev && !pkg.optional)
    .map(([key]) => key);
  assert.deepEqual(missing, [], '请将必需的 DSH peer 加入生产依赖');
});
