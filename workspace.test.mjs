import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile, realpath, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startDsh, terminateChild } from './muzhi-start.mjs';
import { chromium } from 'playwright';

test('隔离工作台首次使用新目录，升级保留旧目录和会话，用户指定的目录不变', {skip: !process.env.WEB_SMOKE}, async t => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'zmzai-default-')));
  t.after(() => rm(base, {recursive: true, force: true}));
  const browser = await chromium.launch({channel: 'chrome'});
  t.after(() => browser.close());
  const homeDir = join(base, 'app'), workspace = join(base,'projects','default-workspace');
  const file = join(homeDir,'storages','workspace.json');
  const read = async () => JSON.parse(await readFile(file,'utf8'));
  async function run() {
    const page = await browser.newPage();
    const app = await startDsh({models:[{model:'example'}]}, {url:'http://127.0.0.1:1',capability:'test'}, {homeDir, workspace});
    try {
      await page.goto(app.url);
      const next=page.getByRole('button',{name:'继续',exact:true});
      await Promise.race([next.waitFor(),page.locator('[data-composer-input]').last().waitFor()]);
      if(await next.isVisible()) await next.click();
      await page.locator('[data-composer-input]').last().waitFor();
      for (let i=0;i<50;i++) {
        if ((await read().catch(()=>null))?.global?.defaultWorkspaceId) break;
        await page.waitForTimeout(100);
      }
    } finally { await page.close(); await terminateChild(app.child); }
    return read();
  }
  const first=await run();
  const id=first.global.defaultWorkspaceId, old=first.tables.workspaces[id];
  assert.equal(old.path,workspace);
  const custom=join(base,'custom'); await mkdir(custom);
  old.path=custom; await writeFile(file,JSON.stringify(first));
  assert.equal((await run()).tables.workspaces[id].path,custom);
  old.path=join(process.env.HOME,'Documents','deepseek-harness','default-workspace');
  await writeFile(file,JSON.stringify(first));
  const upgraded=await run();
  assert.equal(upgraded.tables.workspaces[id].path,old.path);
  assert.deepEqual(upgraded.tables.workspaces[id].sessionIds,old.sessionIds);
  assert.equal(upgraded.tables.workspaces[upgraded.global.defaultWorkspaceId].path,workspace);
  assert.equal((await run()).global.workspaceIds.length,2);
});
