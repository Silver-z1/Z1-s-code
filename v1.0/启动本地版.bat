@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

set "NODE=node"
where node >nul 2>nul
if errorlevel 1 set "NODE=E:\dsh-home\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"

if not exist "data" mkdir "data"

rem 本地预览用的临时配置，只在双击本文件时生效，不会写进 Cloudflare。
if not defined PORT set "PORT=8787"
if not defined ROOM_ID set "ROOM_ID=1811332471"
if not defined AUTH_PEPPER set "AUTH_PEPPER=local-dev-pepper-change-me"
if not defined SITE_HOST set "SITE_HOST=127.0.0.1:8787"

echo.
echo  StreamerConnect v1.0 正式版 · 本地预览
echo  地址：http://127.0.0.1:%PORT%
echo  初始主播账号：%ROOM_ID%
echo  初始密码：default
echo  安全问题：默认问题    答案：default
echo  首次启动会自动建库并创建主播账号。
echo  停止服务：Ctrl + C
echo.

"%NODE%" src/local/server.js
if errorlevel 1 pause
