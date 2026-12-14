const assert = require("node:assert/strict");
const test = require("node:test");
const { selectRelease, assertReleaseNotes } = require("./update-contract.cjs");
const { createHash } = require("node:crypto");
const { createReadStream, existsSync, readFileSync } = require("node:fs");
const { spawn, spawnSync } = require("node:child_process");
const { basename, dirname, join } = require("node:path");
const hash = createHash("sha512").update("fixture").digest("base64");
const notes = { date: "2026-10-19", sections: [{ title: "新功能", items: ["本地项目支持一次选择多个文件夹"] }] };
function manifest() { return { schema: 1, version: "0.5.1", releaseNotes: notes, platforms: {
  "darwin-arm64": { path: "v0.5.1/ZMZAI-Code-0.5.1-macOS-arm64.zip", size: 7, sha512: hash },
  "win32-x64": { path: "v0.5.1/ZMZAI-Code-Setup-0.5.1.exe", size: 7, sha512: hash },
} }; }
test("selects architecture-specific archive or installer", () => {
  assert.match(selectRelease(manifest(), "0.5.0", "darwin", "arm64").name, /macOS-arm64\.zip$/);
  assert.match(selectRelease(manifest(), "0.5.0", "win32", "x64").name, /exe$/);
  assert.throws(() => selectRelease(manifest(), "0.5.0", "darwin", "x64"));
});
test("carries release notes and ignores malformed ones instead of blocking updates", () => {
  assert.deepEqual(selectRelease(manifest(), "0.5.0", "darwin", "arm64").releaseNotes, notes);
  for (const releaseNotes of [
    null,
    { date: "2026-02-30", sections: [{ title: "新功能", items: ["x"] }] },
    { date: "2026-10-19", sections: [] },
    { date: "2026-10-19", sections: [{ title: "", items: ["x"] }] },
    { date: "2026-10-19", sections: [{ title: "新功能", items: [""] }] },
    { date: "2026-10-19", sections: [{ title: "新功能", items: ["x".repeat(241)] }] },
  ]) {
    const m = manifest(); m.releaseNotes = releaseNotes;
    assert.equal(selectRelease(m, "0.5.0", "darwin", "arm64").releaseNotes, null);
  }
});
test("release-side notes validation fails closed", () => {
  assert.deepEqual(assertReleaseNotes(notes), notes);
  assert.throws(() => assertReleaseNotes(null));
  assert.throws(() => assertReleaseNotes({ date: "2026-10-19", sections: [] }));
  assert.throws(() => assertReleaseNotes({ date: "2026-10-19", sections: [{ title: "新功能", items: [] }] }));
  assert.throws(() => assertReleaseNotes({ date: "2026-10-19", sections: Array.from({ length: 9 }, () => ({ title: "节", items: ["x"] })) }));
  assert.throws(() => assertReleaseNotes({ date: "2026-10-19", sections: [{ title: "节", items: Array.from({ length: 31 }, () => "x") }] }));
});
test("same version and downgrade never offered, versions compare numerically", () => {
  assert.equal(selectRelease(manifest(), "0.5.1", "darwin", "arm64"), null);
  assert.equal(selectRelease(manifest(), "0.10.0", "darwin", "arm64"), null);
});
test("rejects unsafe paths, external hosts, invalid sizes and hashes", () => {
  for (const value of ["../evil.zip", "https://evil.test/a.zip", "v0.5.1/ZMZAI-Code-0.5.1-macOS-arm64.zip?evil", "v0.5.1/evil.exe"]) {
    const m = manifest(); m.platforms["darwin-arm64"].path = value;
    assert.throws(() => selectRelease(m, "0.5.0", "darwin", "arm64"));
  }
  for (const size of [-1, 0, 2 ** 32, 1.5]) {
    const m = manifest(); m.platforms["darwin-arm64"].size = size;
    assert.throws(() => selectRelease(m, "0.5.0", "darwin", "arm64"));
  }
  const m = manifest(); m.platforms["darwin-arm64"].sha512 = "invalid";
  assert.throws(() => selectRelease(m, "0.5.0", "darwin", "arm64"));
});
test("download stays explicit when auto update is off and install verifies again", () => {
  const source = readFileSync(join(__dirname, "updater.cjs"), "utf8");
  assert.match(source, /\["available", "paused", "error"\]\.includes\(state\.status\)/);
  assert.match(source, /await verify\(downloaded, release\)/);
  assert.match(source, /redirect: "error"/);
  assert.doesNotMatch(source, /quitAndInstall|autoUpdater|execSync|xattr|showMessageBox/);
  const pkg = JSON.parse(readFileSync(join(__dirname, "../package.json"), "utf8"));
  assert.deepEqual(pkg.build.publish, { provider: "generic", url: "https://zmzai.oss-cn-beijing.aliyuncs.com/releases/zmzai-code/" });
});

test("mirror URLs are optional, validated per artifact, and never block updates", () => {
  const name = "ZMZAI-Code-0.5.1-macOS-arm64.zip";
  const mirror = `https://mirror.example/releases/harness/v0.5.1/${name}`;
  const withMirrors = manifest();
  withMirrors.platforms["darwin-arm64"].mirrors = [mirror, mirror, `http://insecure.example/v0.5.1/${name}`];
  assert.deepEqual(selectRelease(withMirrors, "0.5.0", "darwin", "arm64").mirrors, [mirror]);
  for (const mirrors of [
    `https://mirror.example/v0.5.1/other.zip`,
    [`https://user:pass@mirror.example/v0.5.1/${name}`],
    [`https://mirror.example/v0.5.1/${name}?token=1`],
    [`https://mirror.example/v0.5.1/${name}#fragment`],
    Array.from({ length: 4 }, (_, index) => `https://m${index}.example/v0.5.1/${name}`),
  ]) {
    const m = manifest();
    m.platforms["darwin-arm64"].mirrors = mirrors;
    assert.deepEqual(selectRelease(m, "0.5.0", "darwin", "arm64").mirrors, []);
  }
});


const vm = require("node:vm");
const fs = require("node:fs/promises");
const os = require("node:os");
async function harness(platform, { body = "fixture", autoUpdate = false, execPath: execPathOption, manifest: manifestOption, profile, current = "0.5.0", spawn: spawnOption, fetch: fetchOption } = {}) {
  const root = profile ?? await fs.mkdtemp(join(os.tmpdir(), "lectern-update-test-"));
  const calls = [];
  const spawnCalls = [];
  const execPath = execPathOption ?? (platform === "darwin"
    ? "/Applications/ZMZAI Code.app/Contents/MacOS/ZMZAI Code"
    : "C:\\Program Files\\ZMZAI Code\\ZMZAI Code.exe");
  const electron = {
    app: { isPackaged: true, getVersion: () => current, getPath: () => root, quit: () => calls.push("quit") },
    BrowserWindow: { getAllWindows: () => [] },
  };
  const context = { module: { exports: {} },
    require: (name) => {
      if (name === "electron") return electron;
      if (name === "node:child_process") {
        if (spawnOption) return { spawn: spawnOption };
        return { spawn: (cmd, args, options) => { spawnCalls.push({ cmd, args, options }); return { unref() {} }; } };
      }
      return require(name);
    },
    process: { platform, arch: platform === "darwin" ? "arm64" : "x64", execPath, pid: 4242,
      env: { ZMZAI_UPDATE_RETRY_MS: "1" } },
    Buffer, AbortSignal, AbortController, setTimeout, clearTimeout,
    fetch: async (url, options) => {
      calls.push(["fetch", url, options?.redirect, options?.headers]);
      if (fetchOption) return fetchOption(url, options);
      return new Response(url.endsWith(".json") ? JSON.stringify(manifestOption ?? manifest()) : body);
    },
  };
  vm.runInNewContext(readFileSync(join(__dirname, "updater.cjs"), "utf8"), context);
  const updater = context.module.exports;
  if (!profile) await fs.writeFile(join(root, "settings.json"), JSON.stringify({ autoUpdate: autoUpdate === true }) + "\n", { mode: 0o600 });
  updater.setDataDir(root);
  return { updater, calls, spawnCalls, root };
}
async function waitFor(check, timeout = 2000) {
  const start = Date.now();
  for (;;) {
    const value = check();
    if (value) return value;
    if (Date.now() - start > timeout) throw new Error("等待更新状态超时");
    await new Promise((r) => setTimeout(r, 10));
  }
}
function fetchCount(calls) { return calls.filter((c) => c[0] === "fetch").length; }

test("mac app root climbs out of Contents/MacOS (regression: three levels)", async () => {
  const h = await harness("darwin");
  assert.equal(h.updater.macAppRoot("/Applications/ZMZAI Code.app/Contents/MacOS/ZMZAI Code"), "/Applications/ZMZAI Code.app");
  assert.equal(h.updater.macAppRoot("/Users/a/Applications/ZMZAI Code.app/Contents/MacOS/ZMZAI Code"), "/Users/a/Applications/ZMZAI Code.app");
});

function run(cmd, args) {
  const result = spawnSync(cmd, args, { encoding: "utf8", timeout: 180000 });
  assert.equal(result.status, 0, result.error?.message || result.stderr);
  return result.stdout.trim();
}

function bundleVersion(app) {
  return run("/usr/bin/plutil", ["-extract", "CFBundleShortVersionString", "raw", join(app, "Contents/Info.plist")]);
}

const { signedBundle } = require("../scripts/signed-fixture.cjs");
const { backupPath } = require("./mac-install.cjs");

// 只将网络源和最后的系统 open 重定向到测试夹具。执行实际下载、校验、解压、签名验证和替换脚本。
// 可指定 PACKAGED_UPDATE_ZIP、PACKAGED_PREVIOUS_ZIP，用实际 ZIP 替代小型签名夹具。
async function macScenario(t, { badSignature, wrongName, failMove, failRollback, archive, previous } = {}) {
  const work = await fs.mkdtemp(join(os.tmpdir(), "zmzai-mac-"));
  t.after(() => fs.rm(work, { recursive: true, force: true }));
  const root = join(work, "用户的 Mac's Apps", "ZMZAI Code.app");
  const executable = join(root, "Contents/MacOS/ZMZAI Code");
  const bin = join(work, "bin");
  const opened = join(work, "opened");
  await fs.mkdir(bin);
  await fs.writeFile(join(bin, "open"), '#!/bin/sh\nprintf "%s" "$1" > "$OPENED"\n', { mode: 0o700 });
  if (failMove) {
    await fs.writeFile(join(bin, "mv"), '#!/bin/sh\ncase "$1" in *.zmzai-install.*/"ZMZAI Code.app") echo "injected rename failure" >&2; exit 1;; esac\nexec /bin/mv "$@"\n', { mode: 0o700 });
  }
  if (previous) run("/usr/bin/ditto", ["-x", "-k", previous, dirname(root)]);
  else await signedBundle(root, archive ? "0.0.1" : "0.5.0");
  const from = bundleVersion(root);
  const version = archive ? /^ZMZAI-Code-(\d+\.\d+\.\d+)-macOS-arm64\.zip$/.exec(basename(archive))?.[1] : "0.5.1";
  assert.ok(version, "需要原始升级 ZIP 文件名");
  if (!archive) {
    const candidate = join(work, "source", "ZMZAI Code.app");
    await signedBundle(candidate, version, wrongName);
    if (badSignature) await fs.appendFile(join(candidate, "Contents/MacOS/ZMZAI Code"), "tampered");
    archive = join(work, "update.zip");
    run("/usr/bin/ditto", ["-c", "-k", "--keepParent", candidate, archive]);
  }
  const hash = createHash("sha512");
  for await (const block of createReadStream(archive)) hash.update(block);
  const manifest = { schema: 1, version, platforms: { "darwin-arm64": {
    path: "v" + version + "/ZMZAI-Code-" + version + "-macOS-arm64.zip",
    size: (await fs.stat(archive)).size, sha512: hash.digest("base64"),
  } } };
  const profile = join(work, "profile");
  let job;
  async function boot() {
    const h = await harness("darwin", {
      execPath: executable, current: bundleVersion(root), profile,
      fetch: async url => new Response(url.endsWith(".json") ? JSON.stringify(manifest) : createReadStream(archive)),
      spawn: (cmd, args) => {
        assert.equal(cmd, "/bin/sh");
        assert.ok(args[1].includes(work));
        const child = spawn(cmd, args, { stdio: "ignore", env: { PATH: bin + ":/usr/bin:/bin", OPENED: opened } });
        job = new Promise((resolve, reject) => { child.once("error", reject); child.once("exit", resolve); });
        return { unref() {} };
      },
    });
    h.updater.cleanupOnStartup();
    return h.updater;
  }
  await fs.mkdir(profile);
  const settings = join(profile, "settings.json");
  await fs.writeFile(settings, JSON.stringify({ autoUpdate: true, theme: "light" }));
  const backup = backupPath(profile);
  await fs.mkdir(dirname(backup), { recursive: true });
  await fs.writeFile(backup, "previous backup");
  async function backupVersion() {
    const check = await fs.mkdtemp(join(work, "inspect-"));
    try {
      run("/usr/bin/ditto", ["-x", "-k", backup, check]);
      const app = join(check, "ZMZAI Code.app");
      run("/usr/bin/codesign", ["--verify", "--deep", "--strict", app]);
      return bundleVersion(app);
    } finally { await fs.rm(check, { recursive: true, force: true }); }
  }
  const first = await boot();
  assert.equal((await first.check()).status, "available");
  await waitFor(() => ["ready", "error"].includes(first.getState().status), 180000);
  assert.equal(first.getState().status, "ready", first.getState().error);
  assert.equal(await first.installOnQuitIfReady(), true);
  const status = await job;
  const log = await fs.readFile(join(profile, "logs/update-install.log"), "utf8");
  assert.equal(existsSync(opened), false, "后台更新不应自动拉起用户应用");
  const next = await boot();
  if (badSignature || wrongName || failMove) {
    assert.notEqual(status, 0, log);
    assert.match(next.getState().installError, /安装未完成|更新安装失败/);
    if (failMove) assert.match(log, /injected rename failure/);
    assert.equal(bundleVersion(root), from);
    assert.equal(await fs.readFile(backup, "utf8"), "previous backup");
    assert.deepEqual(await fs.readdir(dirname(root)), [basename(root)]);
    assert.equal(next.autoUpdateEnabled(), true);
    return;
  }
  assert.equal(status, 0, log);
  assert.equal(next.getState().installError, null);
  assert.equal(bundleVersion(root), version);
  assert.equal(await backupVersion(), from);
  run("/usr/bin/codesign", ["--verify", "--deep", "--strict", root]);
  if (process.env.PACKAGED_SMOKE === "1" && process.env.PACKAGED_UPDATE_ZIP === archive) {
    // 直接启动本次更新器安装的那份应用，避免已构建目录正确而 ZIP 产物有问题。
    const smoke = spawnSync(process.execPath, [join(__dirname, "../scripts/packaged-smoke.cjs")], {
      encoding: "utf8", timeout: 180000, env: { ...process.env, PACKAGED_EXEC: executable },
    });
    assert.equal(smoke.status, 0, smoke.error?.message || smoke.stderr);
    t.diagnostic(smoke.stdout.trim());
  }
  if (failRollback) {
    await fs.writeFile(join(bin, "mv"), '#!/bin/sh\ncase "$1" in *.zmzai-install.*/"ZMZAI Code.app") exit 1;; esac\nexec /bin/mv "$@"\n', { mode: 0o700 });
  }
  assert.equal(next.rollback(), true);
  assert.equal(next.rollbackOnQuitIfRequested(), true);
  if (failRollback) {
    assert.equal(await job, 1);
    assert.equal(existsSync(opened), false);
    assert.equal(bundleVersion(root), version);
    assert.equal(await backupVersion(), from);
    assert.deepEqual(JSON.parse(await fs.readFile(settings)), { autoUpdate: true, theme: "light" });
    assert.match((await boot()).getState().installError, /无法回滚/);
    return;
  }
  assert.equal(await job, 0);
  assert.equal(await fs.readFile(opened, "utf8"), root);
  assert.equal(bundleVersion(root), from);
  run("/usr/bin/codesign", ["--verify", "--deep", "--strict", root]);
  assert.deepEqual(await fs.readdir(dirname(root)), [basename(root)]);
  assert.deepEqual(await fs.readdir(dirname(backup)), []);
  assert.equal(next.canRollback(), false);
  assert.deepEqual(JSON.parse(await fs.readFile(settings)), { autoUpdate: false, theme: "light" });
  const restored = await boot();
  assert.equal(restored.autoUpdateEnabled(), false);
  assert.equal((await restored.check()).status, "available");
  assert.equal(await restored.installOnQuitIfReady(), false);
  t.diagnostic("自动更新 " + from + " → " + version + "，手工回滚至 " + from + "，两个应用签名完整");
}

const mac = { skip: process.platform !== "darwin", timeout: 600000 };
test("macOS 自动更新并手工回滚后，保留设置并暂停重新安装", mac, t => macScenario(t));
test("macOS 落位失败时恢复正在使用的版本与上一版备份", mac, t => macScenario(t, { failMove: true }));
test("macOS 手工回滚失败后仍能使用当前版本和原有设置", mac, t => macScenario(t, { failRollback: true }));
test("macOS 拒绝会导致 Electron 找不到辅助进程的主包名称", mac, t => macScenario(t, { wrongName: true }));
test("macOS 签名被破坏的 ZIP 即使散列正确也不能替换当前应用", mac, t => macScenario(t, { badSignature: true }));
if (process.env.PACKAGED_UPDATE_ZIP) {
  test("macOS 真机安装包升级与回滚", mac, t => macScenario(t, {
    archive: process.env.PACKAGED_UPDATE_ZIP, previous: process.env.PACKAGED_PREVIOUS_ZIP,
  }));
}

test("关闭自动更新仍允许手动下载，不破坏其他设置", async t => {
  const h = await harness("darwin", { autoUpdate: true });
  t.after(() => fs.rm(h.root, { recursive: true, force: true }));
  const path = join(h.root, "settings.json");
  await fs.writeFile(path, JSON.stringify({ theme: "light" }));
  assert.equal(h.updater.setAutoUpdateEnabled(false), true);
  assert.deepEqual(JSON.parse(await fs.readFile(path)), { theme: "light", autoUpdate: false });
  assert.equal((await h.updater.check({ manual: true })).status, "available");
  await waitFor(() => h.updater.getState().status === "ready");
  assert.equal(await h.updater.installOnQuitIfReady(), false);
  assert.equal(h.updater.setAutoUpdateEnabled(true), true);
  assert.equal(h.updater.autoUpdateEnabled(), true);
  await fs.writeFile(path, "{invalid");
  assert.equal(h.updater.setAutoUpdateEnabled(false), false);
  assert.equal(await fs.readFile(path, "utf8"), "{invalid");
});

for (const platform of ["darwin", "win32"]) {
  test(`${platform}: manual install is deferred to quit and runs exactly once`, async () => {
    const h = await harness(platform);
    assert.equal((await h.updater.check()).status, "available");
    assert.equal(fetchCount(h.calls), 1);
    assert.equal((await h.updater.download()).status, "ready");
    assert.equal(h.spawnCalls.length, 0);

    assert.equal(await h.updater.install(), true);
    assert.equal(h.calls.includes("quit"), true);
    // 替换必须在 before-quit 收尾后执行，不能在进程还没退时和安装/替换抢目录。
    assert.equal(h.spawnCalls.length, 0);

    assert.equal(await h.updater.installOnQuitIfReady(), true);
    assert.equal(h.spawnCalls.length, 1);
    // 同一进程只允许拉起一次替换脚本（手动安装 + 退出安装不得双跑）。
    assert.equal(await h.updater.installOnQuitIfReady(), false);
    assert.equal(h.spawnCalls.length, 1);
    assert.equal(h.calls.filter((c) => c === "quit").length, 1);

    if (platform === "darwin") {
      const script = h.spawnCalls[0].args[1];
      assert.match(script, /ditto -x -k/);
      assert.ok(script.includes('mv "$root" "$stage/previous"'));
      assert.ok(script.includes('rollback.noindex/previous.zip'));
      assert.match(script, /open '\/Applications\/ZMZAI Code\.app'/);
      assert.match(script, /update-install\.log/);
      assert.match(script, /last-install\.txt/);
    } else {
      const script = readFileSync(h.spawnCalls[0].args[3], "utf8");
      assert.match(script, /ZMZAI-Code-Setup-0\.5\.1\.exe" \/S --updated/);
      assert.match(script, /%ERRORLEVEL%/);
      assert.match(script, /last-install\.txt/);
      assert.match(script, /start "" "C:\\Program Files\\ZMZAI Code\\ZMZAI Code\.exe"/);
    }
  });
}

for (const platform of ["darwin", "win32"]) {
  test(`${platform}: auto update downloads immediately; quit install does not relaunch`, async () => {
    const h = await harness(platform, { autoUpdate: true });
    assert.equal((await h.updater.check()).status, "available");
    await waitFor(() => h.updater.getState().status === "ready");
    assert.equal(fetchCount(h.calls), 2);

    assert.equal(await h.updater.installOnQuitIfReady(), true);
    assert.equal(h.spawnCalls.length, 1);
    if (platform === "darwin") {
      const script = h.spawnCalls[0].args[1];
      assert.ok(script.includes('mv "$root" "$stage/previous"'));
      assert.ok(script.includes('rollback.noindex/previous.zip'));
      assert.doesNotMatch(script, /\n.*open '/);
    } else {
      const script = readFileSync(h.spawnCalls[0].args[3], "utf8");
      assert.match(script, /\/S --updated/);
      assert.doesNotMatch(script, /start "" "C:\\Program Files\\ZMZAI Code\\ZMZAI Code\.exe"/);
    }
  });
}

test("auto update off keeps quit from installing a ready package", async () => {
  const h = await harness("darwin", { autoUpdate: false });
  await h.updater.check(); await h.updater.download();
  assert.equal((await h.updater.getState()).status, "ready");
  assert.equal(await h.updater.installOnQuitIfReady(), false);
  assert.equal(h.spawnCalls.length, 0);
});

test("update state exposes the release notes consumed by the hover card", async () => {
  const h = await harness("darwin");
  const checked = await h.updater.check();
  // updater 跑在 vm 沙箱里，对象原型跨 realm——按 JSON 值比较。
  assert.deepEqual(JSON.parse(JSON.stringify(checked.releaseNotes)), notes);
  assert.deepEqual(JSON.parse(JSON.stringify(h.updater.getState().releaseNotes)), notes);
});

test("install without a ready package or with a corrupted package cannot quit the app", async () => {
  const notReady = await harness("win32");
  assert.equal(await notReady.updater.install(), false);
  assert.equal(notReady.calls.includes("quit"), false);
  for (const body of ["corrupt", "oversized fixture", "short"]) {
    const h = await harness("darwin", { body });
    await h.updater.check();
    assert.equal((await h.updater.download()).status, "error");
    assert.equal(await h.updater.install(), false);
    assert.equal(h.calls.includes("quit"), false);
  }
});
test("rechecks downloaded package before quitting", async () => {
  const h = await harness("win32");
  await h.updater.check(); await h.updater.download();
  const dirs = await fs.readdir(join(h.root, "updates"));
  await fs.writeFile(join(h.root, "updates", dirs[0], "ZMZAI-Code-Setup-0.5.1.exe"), "tampered");
  assert.equal(await h.updater.install(), false);
  assert.equal(h.calls.includes("quit"), false);
  assert.equal(await h.updater.installOnQuitIfReady(), false);
  assert.equal(h.spawnCalls.length, 0);
});

function streamResponse(chunks, init = {}, delay = 15) {
  const stream = new ReadableStream({
    async start(controller) {
      try {
        for (const chunk of chunks) {
          await new Promise((resolve) => setTimeout(resolve, delay));
          controller.enqueue(new Uint8Array(chunk));
        }
        controller.close();
      } catch (error) {
        controller.error(error);
      }
    },
  });
  return new Response(stream, init);
}

test("manifest requests retry transient failures but fail fast on 404", async () => {
  let manifestCalls = 0;
  const retrying = await harness("darwin", { fetch: async (url) => {
    if (url.endsWith(".json") && ++manifestCalls < 3) return new Response("busy", { status: 503 });
    return new Response(url.endsWith(".json") ? JSON.stringify(manifest()) : "fixture");
  } });
  assert.equal((await retrying.updater.check()).status, "available");
  assert.equal(manifestCalls, 3);

  let notFoundCalls = 0;
  const missing = await harness("darwin", { fetch: async () => {
    notFoundCalls += 1;
    return new Response("missing", { status: 404 });
  } });
  assert.equal((await missing.updater.check()).status, "error");
  assert.equal(notFoundCalls, 1);
});

test("pause keeps the partial file and the next download resumes with Range", async () => {
  const payload = Buffer.alloc(64 * 1024, 7);
  const name = "ZMZAI-Code-0.5.1-macOS-arm64.zip";
  const artifact = { schema: 1, version: "0.5.1", platforms: { "darwin-arm64": {
    path: `v0.5.1/${name}`, size: payload.length,
    sha512: createHash("sha512").update(payload).digest("base64"),
  } } };
  const ranges = [];
  const h = await harness("darwin", { manifest: artifact, fetch: async (url, options) => {
    if (url.endsWith(".json")) return new Response(JSON.stringify(artifact));
    const range = options?.headers?.Range ?? null;
    ranges.push(range);
    if (!range) {
      const chunks = Array.from({ length: 16 }, (_, index) => payload.subarray(index * 4096, (index + 1) * 4096));
      return streamResponse(chunks);
    }
    const start = Number(/^bytes=(\d+)-$/.exec(range)[1]);
    return new Response(new Uint8Array(payload.subarray(start)), {
      status: 206,
      headers: { "content-range": `bytes ${start}-${payload.length - 1}/${payload.length}` },
    });
  } });
  await h.updater.check();
  const job = h.updater.download();
  await waitFor(() => h.updater.getState().status === "downloading" && h.updater.getState().percent > 0);
  h.updater.pause();
  const paused = await job;
  assert.equal(paused.status, "paused");
  assert.ok(paused.percent > 0, "paused percent reflects bytes already on disk");
  assert.equal(existsSync(join(h.root, "updates", "v0.5.1", `${name}.partial`)), true);

  const ready = await h.updater.download();
  assert.equal(ready.status, "ready");
  assert.equal(ranges[0], null);
  assert.match(ranges.at(-1), /^bytes=[1-9]\d*-$/);
  assert.equal(readFileSync(join(h.root, "updates", "v0.5.1", name)).length, payload.length);
});

test("a hash mismatch discards the partial file and downloads again", async () => {
  let artifactCalls = 0;
  const h = await harness("darwin", { fetch: async (url) => {
    if (url.endsWith(".json")) return new Response(JSON.stringify(manifest()));
    artifactCalls += 1;
    return new Response(artifactCalls === 1 ? "corrupt" : "fixture");
  } });
  await h.updater.check();
  const state = await h.updater.download();
  assert.equal(state.status, "ready");
  assert.equal(artifactCalls, 2);
  assert.equal(existsSync(join(h.root, "updates", "v0.5.1", "ZMZAI-Code-0.5.1-macOS-arm64.zip")), true);
});

test("falls back to a mirror when the primary download source fails", async () => {
  const name = "ZMZAI-Code-0.5.1-macOS-arm64.zip";
  const mirrored = manifest();
  mirrored.platforms["darwin-arm64"].mirrors = [`https://mirror.example/v0.5.1/${name}`];
  const urls = [];
  const h = await harness("darwin", { manifest: mirrored, fetch: async (url) => {
    urls.push(url);
    if (url.endsWith(".json")) return new Response(JSON.stringify(mirrored));
    if (url.includes("mirror.example")) return new Response("fixture");
    return new Response("unavailable", { status: 503 });
  } });
  await h.updater.check();
  assert.equal((await h.updater.download()).status, "ready");
  assert.equal(urls.filter((url) => url.includes("mirror.example")).length, 1);
});

test("install failures are recorded on disk and surfaced on the next launch", async () => {
  const failed = await harness("win32");
  await fs.mkdir(join(failed.root, "updates"), { recursive: true });
  await fs.writeFile(join(failed.root, "updates", "last-install.txt"), "fail 0.5.1 32\n");
  failed.updater.cleanupOnStartup();
  assert.match(failed.updater.getState().installError, /安装目录被占用/);
  assert.match(failed.updater.getState().installError, /update-install\.log/);
  assert.equal(existsSync(join(failed.root, "updates", "last-install.txt")), false);

  const stale = await harness("win32");
  await fs.mkdir(join(stale.root, "updates"), { recursive: true });
  await fs.writeFile(join(stale.root, "updates", "last-install.txt"), "ok 0.5.1\n");
  stale.updater.cleanupOnStartup();
  assert.match(stale.updater.getState().installError, /仍运行 v0\.5\.0/);

  const current = await harness("win32");
  await fs.mkdir(join(current.root, "updates"), { recursive: true });
  await fs.writeFile(join(current.root, "updates", "last-install.txt"), "ok 0.5.0\n");
  current.updater.cleanupOnStartup();
  assert.equal(current.updater.getState().installError, null);
});

test("startup cleanup keeps fresh partial downloads for resume", async () => {
  const h = await harness("win32");
  const dir = join(h.root, "updates", "v0.5.1");
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(join(dir, "ZMZAI-Code-Setup-0.5.1.exe.partial"), "part");
  await fs.writeFile(join(dir, "ZMZAI-Code-Setup-0.5.1.exe"), "full");
  h.updater.cleanupOnStartup();
  assert.equal(existsSync(join(dir, "ZMZAI-Code-Setup-0.5.1.exe.partial")), true);
  assert.equal(existsSync(join(dir, "ZMZAI-Code-Setup-0.5.1.exe")), false);
});

test('startup retains exactly one rollback archive', async t => {
  const h = await harness('darwin');
  t.after(() => fs.rm(h.root, { recursive: true, force: true }));
  const backup = backupPath(h.root);
  await fs.mkdir(dirname(backup), { recursive: true });
  await fs.writeFile(backup, 'previous');
  h.updater.cleanupOnStartup();
  assert.equal(h.updater.canRollback(), true);
  assert.equal(await fs.readFile(backup, 'utf8'), 'previous');
});

for (const mode of ["withdrawn", "changed", "offline"]) {
  test("安装前重新核对通道，拒绝旧下载 " + mode, async t => {
    let first = true;
    const h = await harness("darwin", { autoUpdate: true, fetch: async url => {
      if (!url.endsWith(".json")) return new Response("fixture");
      const data = manifest();
      if (!first) {
        if (mode === "withdrawn") return new Response("", {status: 404});
        if (mode === "offline") throw Error("offline");
        data.platforms["darwin-arm64"].size++;
      }
      first = false;
      return new Response(JSON.stringify(data));
    }});
    t.after(() => fs.rm(h.root, { recursive: true, force: true }));
    await h.updater.check();
    await waitFor(() => h.updater.getState().status === "ready");
    assert.equal(await h.updater.installOnQuitIfReady(), false);
    assert.equal(h.spawnCalls.length, 0);
  });
}

for (const mode of ["delta", "no map", "bad cache", "no range", "wrong range"]) {
  test("macOS 增量下载与完整包回退 " + mode, async t => {
    const { gzipSync } = require("node:zlib");
    const ranges = [];
    let full = 0;
    const h = await harness("darwin", { fetch: async (url, options) => {
      if (url.endsWith(".json")) return new Response(JSON.stringify(manifest()));
      if (url.endsWith(".blockmap")) {
        if (mode === "no map") return new Response(null, { status: 404 });
        const tail = url.includes("0.5.0") ? "B" : "C";
        return new Response(gzipSync(JSON.stringify({ version: "2", files: [
          { offset: 0, sizes: [5, 2], checksums: ["A".repeat(24), tail.repeat(24)] },
        ] })));
      }
      if (options.headers.Range) {
        ranges.push(options.headers.Range);
        if (mode === "no range") return new Response("fixture");
        return new Response("re", { status: 206, headers: {
          "Content-Range": mode === "wrong range" ? "bytes 0-1/7" : "bytes 5-6/7",
        } });
      }
      full++;
      return new Response("fixture");
    } });
    t.after(() => fs.rm(h.root, { recursive: true, force: true }));
    const dir = join(h.root, "updates", "v0.5.0");
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(join(dir, "ZMZAI-Code-0.5.0-macOS-arm64.zip"), mode === "bad cache" ? "aaaaa00" : "fixtu00");
    h.updater.cleanupOnStartup();
    await h.updater.check();
    assert.equal((await h.updater.download()).status, "ready");
    assert.deepEqual(ranges, mode === "no map" ? [] : ["bytes=5-6"]);
    assert.equal(full, mode === "delta" ? 0 : 1);
    assert.equal(await fs.readFile(join(h.root, "updates", "v0.5.1", "ZMZAI-Code-0.5.1-macOS-arm64.zip"), "utf8"), "fixture");
  });
}
