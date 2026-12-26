@echo off
rem zmzai CLI shim（Windows 便携版：与本文件同目录的 resources\app\bin\zmzai.mjs）。
rem 用户把本文件所在目录加入 PATH 即可使用；ELECTRON_RUN_AS_NODE 让 Electron
rem 二进制充当 node 运行时，不依赖系统安装的 node。
set "APP_ROOT=%~dp0.."
set "ELECTRON_RUN_AS_NODE=1"
"%APP_ROOT%\ZMZAI Code.exe" "%APP_ROOT%\resources\app\bin\zmzai.mjs" %*
