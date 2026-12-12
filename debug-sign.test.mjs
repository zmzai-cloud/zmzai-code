import { test } from 'node:test'; import assert from 'node:assert/strict'; import { createRequire } from 'node:module';
const { signDebugApp } = createRequire(import.meta.url)('./scripts/debug-sign.cjs');
test('调试签名先签后严格验证，失败立即中止打包', () => {
  const calls=[]; const run=(exe,args)=>{calls.push({exe,args});return {status:0}};
  signDebugApp('/tmp/Example.app',run);
  assert.deepEqual(calls[0].args,['--force','--deep','--sign','-','/tmp/Example.app']);
  assert.deepEqual(calls[1].args,['--verify','--deep','--strict','/tmp/Example.app']);
  assert.throws(()=>signDebugApp('/tmp/Example.app',()=>({status:1,stderr:'failed'})),/签名/);
});
