// Run with Node 24 against two separately prepared Code checkouts. See docs/dsh-migration-check.md.
import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const model = 'migration-demo';
const json = async file => JSON.parse(await readFile(file, 'utf8'));
const signal = () => AbortSignal.timeout(10_000);

async function until(label, check) {
  const deadline = Date.now() + 30_000;
  do {
    const value = await check();
    if (value) return value;
    await sleep(100);
  } while (Date.now() < deadline);
  throw Error('等待超时，' + label);
}
const exists = file => access(file).then(() => true, error => {
  if (error.code === 'ENOENT') return false;
  throw error;
});

// The same module is a temporary Cordis plugin in each DSH child. Neither
// version receives prebuilt sessions or prebuilt workspace records.
export const inject = ['sessionController', 'workspaceRegistry', 'workspaceController'];
export function apply(ctx, { ready, result, phase, paths, multi }) {
  async function publish(value) {
    await writeFile(result + '.tmp', JSON.stringify(value));
    await rename(result + '.tmp', result);
  }
  until('DSH 启动', () => exists(ready))
    .then(() => exercise(ctx, phase, paths, multi))
    .then(publish, error => publish({ error: error.stack }));
}

async function exercise({ sessionController: controller, workspaceRegistry: registry, workspaceController }, phase, paths, multi) {
  const events = async sessionId => {
    const { records } = await controller.events({ address: { kind: 'session', sessionId }, maxMessages: 64 }, signal());
    return records.filter(r => r.type === 'event').map(r => r.event);
  };
  const history = async sessionId => (await events(sessionId)).flatMap(({ type, data }) => {
    if (type === 'user/message' && data.source?.kind === 'user') return data.content.map(c => c.text);
    if (type === 'assistant/message') return data.message.content.filter(c => c.type === 'text').map(c => c.text);
    return [];
  });
  async function prompt(sessionId, text, turns) {
    const { accepted } = await controller.prompt({
      sessionId, requestId: crypto.randomUUID(), mode: 'queue', content: [{ type: 'text', text }],
    }, signal());
    assert.ok(accepted);
    await until(text, async () => {
      const done = (await events(sessionId)).filter(e => e.type === 'turn/end');
      if (done.length < turns) return false;
      assert.equal(done.at(-1).data.reason.kind, 'completed', text);
      return true;
    });
  }

  if (multi) {
    return exerciseDirectories({ controller, workspaceController, registry, prompt, history }, paths, multi);
  }

  if (phase === 'seed') {
    const initial = await registry.initializeDefault(async () => paths[0]);
    for (const [i, path] of paths.entries()) {
      const workspace = i === 0 ? initial : await registry.create(path);
      const { sessionId } = await controller.create({ workspaceId: workspace.id });
      await prompt(sessionId, '问候-' + i, 1);
    }
  }

  const workspaces = registry.list().map(w => ({
    id: w.id, path: w.path ?? registry.environments.mainDirectory(w.defaultEnvironmentId), sessionIds: w.sessionIds,
  }));
  const { items } = await controller.list({}, signal());
  const sessions = [];
  for (const { sessionId, cwd } of items) {
    const i = paths.indexOf(cwd);
    assert.ok(i >= 0, '不在临时项目内的会话目录 ' + cwd);
    const expected = ['问候-' + i, '回复-' + i];
    if (phase === 'upgrade' && i > 0) {
      assert.deepEqual(await history(sessionId), expected);
      await prompt(sessionId, '续聊-' + i, 2);
    }
    if (phase !== 'seed' && phase !== 'rollback' && i > 0) expected.push('续聊-' + i, '已读-' + i);
    assert.deepEqual(await history(sessionId), expected);
    if (phase === 'restart') {
      // The old assistant's reply is absent from the prompt and the session title.
      const query = expected[1];
      await until('从旧回答找回会话 ' + query, async () => {
        const hits = [];
        for await (const frame of controller.searchStream({ query, archived: 'exclude' }, signal())) {
          if (frame.type === 'matches') hits.push(...frame.items);
          if (frame.type === 'done') {
            assert.ok(frame.available, '工作台未启用会话搜索');
            if (!frame.complete) return false;
          }
        }
        assert.deepEqual(hits.map(hit => hit.sessionId), [sessionId], query);
        assert.ok(hits[0].snippet.includes(query), query);
        return true;
      });
    }
    sessions.push({ sessionId, cwd });
  }
  return { workspaces, sessions };
}

// Exercise the same environment write and workspace feed as the 0.4 client.
// A separate workspace with the same basename must remain independent.
async function exerciseDirectories({ controller, workspaceController: ui, registry, prompt, history }, paths, multi) {
  const { workspaceId, oldId, extra } = multi;
  const first = paths[1], other = paths[2];
  const environmentId = registry.get(workspaceId).defaultEnvironmentId;
  const resources = dirs => dirs.map(path => ({ kind: 'dir', path }));
  let newId = multi.newId;
  async function check(dirs, archived = []) {
    const feed = ui.follow(signal());
    const { value: frame } = await feed.next();
    await feed.return();
    assert.equal(frame.type, 'baseline');
    const { items, environments, archivedSessionIds } = frame.value;
    const view = items.find(w => w.workspaceId === workspaceId);
    const roots = id => environments.find(e => e.environmentId === id).resources;
    assert.equal(items.length, paths.length, '附加目录不能创建新工作区');
    assert.equal(view.defaultEnvironmentId, environmentId);
    assert.equal(view.path, dirs[0]);
    assert.deepEqual(roots(environmentId), resources(dirs));
    assert.deepEqual(roots(items.find(w => w.path === other).defaultEnvironmentId), resources([other]));
    assert.deepEqual(archivedSessionIds, archived);
    assert.deepEqual([...view.sessionIds].sort(), (newId ? [oldId, newId] : [oldId]).sort());
    const sessions = (await controller.list({}, signal())).items;
    for (const [id, path] of [[oldId, first], [newId, extra]]) {
      if (!id || archived.includes(id)) continue;
      assert.equal(sessions.find(s => s.sessionId === id)?.cwd, path, '工作区目录调整不能改变已有会话的 cwd');
    }
    return view.sessionIds;
  }
  async function replace(dirs) {
    await ui.updateEnvironment({ environmentId, resources: resources(dirs) });
    return check(dirs);
  }
  const prior = ['问候-1', '回复-1', '续聊-1', '已读-1'];
  const expanded = [...prior, '同组-1', '已读-1', '跨读-3', '已读-3', '换序-1', '已读-1', '移除-1', '已读-1'];
  if (!newId) {
    await check([first]);
    assert.deepEqual(await history(oldId), prior);
    await replace([first, extra]);
    for (const dirs of [[], [first, first], [first, join(extra, 'owner.txt')]]) {
      await assert.rejects(ui.updateEnvironment({ environmentId, resources: resources(dirs) }),
        { code: 'workspace/environment-resources-invalid' });
      await check([first, extra]);
    }
    await prompt(oldId, '同组-1', 3);
    await prompt(oldId, '跨读-3', 4);
    await replace([extra, first]);
    await prompt(oldId, '换序-1', 5);
    newId = (await controller.create({ workspaceId })).sessionId;
    assert.notEqual(newId, oldId);
    await check([extra, first]);
    await prompt(newId, '新建-3', 1);
    // Temporarily drop the new session's starting folder from the environment.
    await replace([first]);
    await prompt(oldId, '移除-1', 6);
    const order = await replace([first, extra]);
    await registry.pinSession(newId);
    await ui.archiveSession({ sessionId: oldId });
    assert.deepEqual(await check([first, extra], [oldId]), order);
    return { ...multi, newId, environmentId, order };
  }
  assert.equal(environmentId, multi.environmentId);
  assert.deepEqual([...registry.pinnedSessionIds], [newId], '重开后应保留收藏');
  assert.deepEqual(await check([first, extra], [oldId]), multi.order);
  await ui.unarchiveSession({ sessionId: oldId });
  assert.deepEqual(await check([first, extra]), multi.order);
  assert.deepEqual(await history(oldId), expanded);
  assert.deepEqual(await history(newId), ['新建-3', '已读-3']);
  for (const { sessionId, cwd } of multi.others) {
    const index = paths.indexOf(cwd);
    const expected = ['问候-' + index, '回复-' + index];
    if (index > 0) expected.push('续聊-' + index, '已读-' + index);
    assert.deepEqual(await history(sessionId), expected);
    const row = (await controller.list({}, signal())).items.find(s => s.sessionId === sessionId);
    assert.equal(row?.cwd, cwd);
  }
  await prompt(oldId, '重开-1', 7);
  await prompt(newId, '重开-3', 2);
  assert.deepEqual(await history(oldId), [...expanded, '重开-1', '已读-1']);
  assert.deepEqual(await history(newId), ['新建-3', '已读-3', '重开-3', '已读-3']);
  assert.deepEqual(await check([first, extra]), multi.order);
  return multi;
}

// A resumed session must send its original exchange, then read the correct
// same-named file via DSH's real tool. Never accept a path from the request.
async function reply(req, res, first, extra) {
  if (req.url !== '/relay/chat/completions') return res.writeHead(404).end();
  let body = '';
  req.setEncoding('utf8');
  for await (const chunk of req) body += chunk;
  const { messages, model:selected } = JSON.parse(body);
  assert.equal(selected,model,'迁移后应继续使用原模型');
  const users = messages.filter(m => m.role === 'user').map(m => JSON.stringify(m.content));
  const label = /(问候|续聊|同组|跨读|换序|新建|移除|重开)-(\d)/;
  const turn = messages.findLastIndex(m => m.role === 'user' && label.test(JSON.stringify(m.content)));
  assert.ok(turn >= 0, '模型请求缺少测试问题');
  const [, action, id] = JSON.stringify(messages[turn].content).match(label);
  let delta = { content: '回复-' + id };
  if (action === '续聊') {
    const previous = messages.filter(m => m.role === 'assistant').map(m => m.content);
    assert.ok(users.some(text => text.includes('问候-' + id)), '模型请求缺少原问题');
    assert.ok(JSON.stringify(previous).includes('回复-' + id), '模型请求缺少原回复');
  }
  if (action !== '问候') {
    // Earlier tool results stay in the transcript. Only this turn may answer.
    const output = messages.slice(turn + 1).findLast(m => m.role === 'tool');
    if (!output) {
      if (['同组', '新建', '移除', '重开'].includes(action)) {
        // DSH keeps old context in history. Inspect only the current turn's
        // context, never treating a path in an earlier read call as evidence.
        const context = messages.slice(turn + 1).filter(m => m.role === 'user')
          .flatMap(m => typeof m.content === 'string' ? [m.content] : m.content.map(c => c.text ?? ''));
        const expected = JSON.stringify([id === '1' ? extra : first]);
        assert.equal(context.some(block => block.includes(expected)), action !== '移除', action + ' 模型上下文的附加目录');
      }
      const file_path = action === '跨读' ? join(extra, 'owner.txt') : 'owner.txt';
      delta = { tool_calls: [{ index: 0, id: 'read_' + turn, type: 'function',
        function: { name: 'read', arguments: JSON.stringify({ file_path }) } }] };
    } else {
      assert.deepEqual(JSON.stringify(output).match(/OWNER-\d/g), ['OWNER-' + id], JSON.stringify(output).slice(0, 350));
      delta = { content: '已读-' + id };
    }
  }
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const [part, reason] of [[{ role: 'assistant', ...delta }, null], [{}, delta.tool_calls ? 'tool_calls' : 'stop']]) {
    const choices = [{ index: 0, delta: part, finish_reason: reason }];
    res.write('data: ' + JSON.stringify({ model, choices, object: 'chat.completion.chunk' }) + '\n\n');
  }
  res.end('data: [DONE]\n\n');
}

async function verify(base, gateway, old, next, legacy, extra, direct) {
  const initial = legacy ? join(base, 'Documents', 'deepseek-harness', 'default-workspace') : join(base, '自选目录');
  const target = join(base, 'ZMZAI Code', 'default-workspace');
  const paths = [initial, join(base, '甲', 'orders'), join(base, '乙', 'orders')];
  const homeDir = join(base, '.dsh');
  Object.assign(process.env, {
    HOME: base, USERPROFILE: base, TMPDIR: base, TEMP: base, TMP: base, DSH_HOME: homeDir, ZMZAI_DSH_HOME: homeDir,
  });
  for (const [i, path] of paths.entries()) {
    await mkdir(path, { recursive: true });
    await writeFile(join(path, 'owner.txt'), 'OWNER-' + i);
  }
  process.chdir(base);
  async function launch(phase, multi, data = homeDir) {
    const seed = phase === 'seed' || phase === 'rollback';
    // Build the full multi-directory, archived and pinned state on 1.2.4,
    // then exercise it on the candidate without a format conversion.
    const useOld = direct ? phase!=='restore' : seed;
    const { startDsh, terminateChild } = await import(pathToFileURL(join(useOld ? old : next, 'muzhi-start.mjs')));
    const ready = join(base, phase + '.ready'), result = join(base, phase + '.json');
    let child;
    try {
      await startDsh({ models: [{ model }] }, gateway, {
        homeDir: data, workspace: seed ? initial : target, tempDir: base,
        // Force the launcher's optional Go integration off, even if a real bridge is installed.
        goBridgeDir: join(base, 'migration-go-disabled'),
        onChild: c => { child = c; },
        extraPatch: [
          { insert: [{ id: 'migration', name: import.meta.url, inject, config: { ready, result, phase, paths, multi } }] },
          { id: 'session-title-llm', disabled: true },
        ],
      });
      await writeFile(ready, '');
      await until(phase, () => {
        if (child.exitCode !== null || child.signalCode) throw Error(phase + ' 工作台提前退出');
        return exists(result);
      });
    } finally {
      await terminateChild(child);
    }
    const value = await json(result);
    if (value.error) throw Error(value.error);
    return value;
  }
  let original, migrated, initialSessions;
  for (const phase of ['seed', 'upgrade', 'restart']) {
    const seed = phase === 'seed';
    const { workspaces, sessions } = await launch(phase);
    const { global } = await json(join(homeDir, 'storages', 'workspace.json'));
    const current = workspaces.find(w => w.id === global.defaultWorkspaceId);
    assert.equal(current?.path, seed || !legacy ? initial : target, phase + ' 默认工作区');
    assert.equal(workspaces.length, paths.length + (legacy && !seed ? 1 : 0));
    if (legacy && !seed) assert.deepEqual(current.sessionIds, [], '新默认目录不应接管旧会话');
    assert.equal(sessions.length, paths.length);
    for (const path of paths) {
      const ws = workspaces.find(w => w.path === path);
      const session = sessions.find(s => s.cwd === path);
      assert.ok(ws && session, path);
      assert.deepEqual(ws.sessionIds, [session.sessionId]);
      if (original) assert.deepEqual(ws, original.find(w => w.path === path));
    }
    if (seed) { original = workspaces; initialSessions = sessions; }
    if (phase === 'upgrade') migrated = workspaces;
    if (phase === 'restart') assert.deepEqual(workspaces, migrated);
    const label = { seed: '旧版创建', upgrade: direct ? '旧版续聊' : '升级续聊',
      restart: direct ? '旧版重启并找回原问答' : '新版重启并按旧回答找回' }[phase];
    console.log(legacy ? '历史默认目录' : '自选目录', label, workspaces.length, '个工作区', sessions.length, '个会话');
  }
  if (!legacy) {
    const workspace = original.find(w => w.path === paths[1]);
    await mkdir(extra, { recursive: true });
    await writeFile(join(extra, 'owner.txt'), 'OWNER-3');
    const others = initialSessions.filter(row => row.cwd !== paths[1]);
    const added = await launch('expand', { workspaceId: workspace.id, oldId: workspace.sessionIds[0], extra, others });
    console.log('多目录工作区，新增、换序、移除和恢复目录，新旧会话目录独立，旧会话已归档。');
    const file = join(homeDir, 'cordis.patch.yml');
    const config = await json(file);
    const providers = rows => rows.find(row => row.id === 'llm-pi-ai').config.providers;
    const custom = { api: 'openai-completions', apiKeyEnv: 'DEMO_API_KEY', baseURL: gateway.url+'/demo', models: [{id:'offline-demo'}] };
    providers(config).demo = custom;
    await writeFile(file, JSON.stringify(config));
    await launch('restore', added);
    assert.deepEqual(providers(await json(file)).demo, custom, '自定义渠道丢失');
    console.log('多目录重启后环境和会话顺序不变，恢复归档后新旧会话均读到各自的同名文件。');
  }
  if (direct) {
    assert.equal(await exists(join(homeDir,'migration-backups')),false);
    return;
  }
  // Never downgrade the upgraded files in place. Start the original binary
  // against a verified copy and ask its controller for the exact old turns.
  const { verifyWorkspaceMigration, restoreWorkspaceMigration } = await import(pathToFileURL(join(next, 'workspace-migration.mjs')));
  const backups = join(homeDir, 'migration-backups');
  const names = (await readdir(backups)).filter(name => name.startsWith('dsh-0.3-'));
  assert.equal(names.length, 1, '重启和多目录操作不重复备份');
  const backup = join(backups, names[0]);
  const manifest = await verifyWorkspaceMigration(backup);
  assert.ok(manifest.files.some(row => row.path.startsWith('sessions/')));
  const restored = join(base, 'restored-0.3');
  const originalFile = join(homeDir, 'storages', 'workspace.json');
  const upgraded = await readFile(originalFile);
  await restoreWorkspaceMigration(backup, restored);
  const rollback = await launch('rollback', null, restored);
  assert.deepEqual(rollback.workspaces, original);
  const byId = list => [...list].sort((a,b) => a.sessionId.localeCompare(b.sessionId));
  assert.deepEqual(byId(rollback.sessions), byId(initialSessions));
  assert.deepEqual(await readFile(originalFile), upgraded);
  console.log('已用 0.3 打开独立恢复目录，原始会话 ID、目录及问答一致，0.4 原目录未改动。');

}

if (import.meta.main || process.argv[1] === import.meta.filename) {
  const args = process.argv.slice(2);
  assert.equal(args.length, 2, '使用方法 node scripts/verify-dsh-migration.mjs <旧版 Code 目录> <新版 Code 目录>');
  const [old, next] = await Promise.all(args.map(path => realpath(path)));
  const versions = await Promise.all([old, next].map(root => json(join(root, 'node_modules/@deepseek-ai/dsh/package.json'))));
  const direct=versions[0].version.startsWith('0.4.');
  if (!direct) assert.equal(versions[0].version, '0.3.0-rc.2');
  assert.match(versions[1].version, /^0\.4\./);
  console.log(versions[0].version, '→', versions[1].version);
  const cwd = process.cwd();
  const temp = await realpath(await mkdtemp(join(tmpdir(), 'zmzai-migration-')));
  // This process is only the CLI. Do not pass developer credentials, proxy URLs or application homes to DSH.
  for (const key of Object.keys(process.env)) {
    if (!/^(PATH|LANG|SHELL|SYSTEMROOT|WINDIR)$/i.test(key)) delete process.env[key];
  }
  const first = join(temp, 'custom', '甲', 'orders'), extra = join(temp, 'custom', '丙', 'orders');
  const server = createServer((req, res) => reply(req, res, first, extra).catch(error => {
    console.error(error);
    res.writeHead(400).end();
  }));
  try {
    await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
    const gateway = { url: 'http://127.0.0.1:' + server.address().port, capability: 'migration-demo' };
    for (const legacy of direct?[false]:[true,false]) await verify(join(temp, legacy ? 'legacy' : 'custom'), gateway, old, next, legacy, extra, direct);
    console.log(direct?'直接升级验证通过，保留原收藏、归档、多目录环境和模型，未触发旧版迁移。':
      '迁移验证通过，保留 6 条旧会话，验证 4 次跨版本续聊及同一工作区内两个目录的新旧会话。');
  } finally {
    server.closeAllConnections();
    server.close();
    process.chdir(cwd);
    await rm(temp, { recursive: true, force: true });
  }
}
