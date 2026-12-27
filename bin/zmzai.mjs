#!/usr/bin/env node
// zmzai 启动壳：PATH 安装（npm global / App 内置链接）的固定入口。
// 实现都在 zmzai-cli.mjs；这里只做路径解析——无论壳被链接到哪，
// 都按符号链接真实位置找到安装树里的模块。
import { realpathSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const real = pathToFileURL(realpathSync(fileURLToPath(import.meta.url))).href;
const { main } = await import(new URL('../zmzai-cli.mjs', real).href);

main().then(code => { process.exitCode = code; }).catch(error => {
  console.error(String(error?.message || error));
  process.exitCode = 1;
});
