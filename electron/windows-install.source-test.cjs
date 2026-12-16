const { test } = require('node:test');
const assert = require('node:assert/strict');
const { promisify } = require('node:util');
const { execFileSync, execFile } = require('node:child_process');
const { join, relative } = require('node:path');
const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { stageWindows, marker } = require('./windows-install.cjs');

const windows = process.platform === 'win32';
const shell = windows ? undefined : process.env.TEST_PWSH;
const exe = 'ZMZAI Code.exe';
async function fixture(t) {
  const base = await fs.mkdtemp(join(tmpdir(), "Code 更新 ' & "));
  t.after(() => fs.rm(base,{recursive:true,force:true,maxRetries:5}));
  const root = join(base,'ZMZAI Code'), source = join(base,'source');
  const profile = join(base,'data'), archive = join(profile,'update.zip');
  for (const dir of ['updates','logs']) await fs.mkdir(join(profile, dir), {recursive:true});
  for (const [dir,version] of [[root,'1.0.0'],[source,'1.0.1']]) {
    await fs.mkdir(join(dir,'resources','app'),{recursive:true});
    const pkg = {version, name:'zmzai-code', updatePublicKey:'key'};
    await fs.writeFile(join(dir,'resources/app/package.json'), JSON.stringify(pkg));
    await fs.writeFile(join(dir, marker),JSON.stringify({version, arch:'x64', files:[exe,'resources']}));
    await fs.copyFile(windows ? join(process.env.SystemRoot,'System32','whoami.exe') : '/usr/bin/true',join(dir,exe));
  }
  if (windows) execFileSync(join(process.env.SystemRoot,'System32','tar.exe'),
    ['-a','-cf',relative(source,archive),exe,'resources',marker],{cwd:source});
  else execFileSync('zip',['-qr',archive,exe,'resources',marker],{cwd:source});
  const expected = await fs.readFile(archive);
  return { executable:join(root,exe), profile, archive, version:'1.0.1', current:'1.0.0', key:'key',
    ...(!windows ? {tar:'/usr/bin/tar',shell:shell || '/bin/sh'} : {}),
    verify:async file => { assert.notEqual(file,archive); assert.deepEqual(await fs.readFile(file),expected); } };
}
test('Windows 便携包拒绝混用目录、校验错误及错误版本，原目录不变',async t=>{
  const options=await fixture(t);
  const foreign=join(options.executable,'..','用户文档.txt');
  await fs.writeFile(foreign,'keep');
  await assert.rejects(stageWindows(options),/单独/);
  assert.equal(await fs.readFile(foreign,'utf8'),'keep');
  await fs.unlink(foreign);
  await assert.rejects(stageWindows({...options,verify:async()=>{throw Error('hash');}}),/hash/);
  await assert.rejects(stageWindows({...options,version:'1.2.0'}),/不匹配/);
  await fs.access(options.executable);
});
for (const fail of [false,true]) {
  test('Windows 便携包实际替换脚本'+(fail?'启动失败恢复原目录':'保留旧版并重新启动'), {
    skip: !windows && !shell, timeout: 60000,
  },async t=>{
    const options = await fixture(t);
    const staged = await stageWindows(options);
    if (fail) await fs.unlink(join(staged.candidate,exe));
    // Simulate the real quit path. The worker must outlive Node and wait for
    // its parent to release the original executable before renaming the folder.
    const launch = `
      const options = JSON.parse(process.env.TEST_INSTALL);
      require('./windows-install.cjs').launchSwap(options).then(() => {
        const info = require('node:path').join(options.root, 'zmzai-portable.json');
        require('node:assert/strict').equal(require(info).version, '1.0.0');
      });
    `;
    await promisify(execFile)(process.execPath, ['-e', launch], {cwd: __dirname, timeout: 30000,
      env:{...process.env, TEST_INSTALL:JSON.stringify(staged)}});
    const resultFile = join(options.profile,'updates/last-install.txt');
    const target = fail ? 'fail 1.0.1 1' : 'ok 1.0.1';
    let result;
    for (let i=0; i<200; i++) {
      result = await fs.readFile(resultFile,'utf8').catch(()=>'');
      if (result === target) break;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    const log = await fs.readFile(join(options.profile,'logs/update-install.log'),'utf8').catch(()=>'');
    assert.equal(result,target,log);
    const version = async path => JSON.parse(await fs.readFile(join(path,marker))).version;
    assert.equal(await version(staged.root),fail?'1.0.0':'1.0.1',log);
    if (!fail) assert.equal(await version(join(staged.stage,'previous')),'1.0.0');
    await fs.access(options.executable);
  });
}
