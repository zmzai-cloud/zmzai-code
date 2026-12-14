import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createKeychainStore } from './keychain-store.mjs';

test('钥匙串条目按上游隔离，秘密仅通过标准输入传递', async () => {
  const calls = [];
  const invoke = async (action, service, value) => { calls.push({ action, service, value }); return action === 'get' ? 'muzhi_session=saved' : ''; };
  const first = createKeychainStore({ origin: 'https://blog.example', invoke });
  const second = createKeychainStore({ origin: 'https://other.example', invoke });
  await first.set('muzhi_session=secret');
  assert.equal(await first.get(), 'muzhi_session=saved');
  await first.delete(); await second.get();
  assert.deepEqual(calls.map(x => x.action), ['set', 'get', 'delete', 'get']);
  assert.notEqual(calls[0].service, calls[3].service);
  assert.equal(calls[0].service.includes('secret'), false);
  assert.equal(calls[0].value, 'muzhi_session=secret');
});

test('发布版优先调用预编译钥匙串助手，开发环境可回退 Swift', async () => {
  const { keychainCommand } = await import('./keychain-store.mjs');
  assert.deepEqual(keychainCommand({ helper: '/app/keychain-helper.swift', binary: '/app/keychain-helper', exists: () => true }), { executable: '/app/keychain-helper', prefix: [] });
  assert.deepEqual(keychainCommand({ helper: '/app/keychain-helper.swift', binary: '/app/keychain-helper', exists: () => false }), { executable: '/usr/bin/swift', prefix: ['/app/keychain-helper.swift'] });
});

test('隔离测试命名空间不覆盖用户实际登录态', async () => {
  const calls=[]; const invoke=async (_action, service)=>{calls.push(service);return ''};
  await createKeychainStore({origin:'https://blog.example',invoke}).get();
  await createKeychainStore({origin:'https://blog.example',namespace:'cloud.zmzai.dsh.test.fixture',invoke}).get();
  assert.notEqual(calls[0],calls[1]);
  assert.throws(()=>createKeychainStore({origin:'https://blog.example',namespace:'../bad',invoke}),/命名空间/);
});

test('仅官方 Blog 新旧域名共用已有的钥匙串条目', async () => {
  const services = [];
  const invoke = async (_, service) => { services.push(service); };
  for (const origin of ['https://muzhi.zmzai.cloud', 'https://blog.zmzai.cloud',
    'https://blog.zmzai.cloud:8443', 'https://blog.zmzai.cloud.example']) {
    await createKeychainStore({ origin, invoke }).get();
  }
  assert.equal(services[0], services[1]);
  assert.notEqual(services[0], services[2]);
  assert.notEqual(services[0], services[3]);
});
