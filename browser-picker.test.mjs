import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

// Exercise the installed chooser after the actual preload. Capture the Loader
// entry and browser advertisement without opening an operating-system dialog.
const probe = `
  import { apply } from '@deepseek-ai/dsh-host-directory-picker-auto';
  const entries = [], rows = [];
  await apply({
    webServer: { host: '127.0.0.1' },
    connection: { allowsRemoteAuthorities: false },
    get: () => undefined,
    on(event, listener) { if (event === 'webserver/index-inject') listener(rows); },
    effect: install => install(),
    loader: {
      create({ name }) { entries.push(name); return 'test'; },
      resolve() { return { fiber: { async await() {} } }; },
    },
  });
  const advertised = rows.filter(r => r.name === '__DSH_DIRECTORY_PICKER_BACKEND__').map(r => r.value.kind);
  console.log(JSON.stringify({ entries, advertised }));
`;

test('0.4 浏览器模式保留工作区目录流程，所选后端与页面通告一致，普通启动仍由上游选择', async t => {
  const home = await mkdtemp(join(tmpdir(), 'zmzai-picker-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const normal = ['darwin', 'win32'].includes(process.platform) ? 'native' : 'browse';
  for (const browserPicker of [true, false]) {
    const { stdout } = await promisify(execFile)(process.execPath,
      ['--import', './workspace-bootstrap.mjs', '--input-type=module', '-e', probe], {
        cwd: import.meta.dirname,
        env: {
          PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT,
          HOME: home, USERPROFILE: home, DSH_HOME: home, ZMZAI_WORKSPACE: home,
          ...(browserPicker ? { ZMZAI_BROWSER_PICKER: '1' } : {}),
        },
      });
    const kind = browserPicker ? 'browse' : normal;
    assert.deepEqual(JSON.parse(stdout), {
      entries: ['@deepseek-ai/dsh-host-directory-picker-' + kind],
      advertised: [kind],
    });
  }
});
