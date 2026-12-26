#!/bin/sh
# zmzai CLI shim（macOS 由安装事务写入 /usr/local/bin 或 ~/.zmzai/bin）。
# Electron 二进制 + ELECTRON_RUN_AS_NODE 即纯 node 运行时：不依赖系统安装的 node
# （DSH 引擎要求 ^24.22.3 || >=26.13.1，系统 node 版本不可控）。shim 内写死 App
# 绝对路径；bin/zmzai.mjs 自身按 realpath 解析安装树，App 更新后无需重写。
ELECTRON_RUN_AS_NODE=1 exec "/Applications/ZMZAI Code.app/Contents/MacOS/ZMZAI Code" "/Applications/ZMZAI Code.app/Contents/Resources/app/bin/zmzai.mjs" "$@"
