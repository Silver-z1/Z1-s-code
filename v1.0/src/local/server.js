/**
 * 本地开发服务器：把 Cloudflare Worker 当成普通 fetch handler 跑起来。
 * 用法：node src/local/server.js
 * 环境变量：PORT（默认 8787）、HOST、DATA_FILE、AUTH_PEPPER、
 *           ROOM_ID、SITE_HOST、ALLOW_VIEWER_REGISTRATION
 */

import http from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LocalD1 } from './d1.js';
import worker from '../worker.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const assetsDir = path.join(root, 'public', 'assets');

const port = Number(process.env.PORT || 8787);
const host = process.env.HOST || '127.0.0.1';
const dataFile = process.env.DATA_FILE || path.join(root, 'data', 'local.db');
const pepper = process.env.AUTH_PEPPER || 'local-dev-pepper-change-me';

await mkdir(path.dirname(dataFile), { recursive: true });
const db = new LocalD1(dataFile);

const MIME = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2'
};

const assets = {
  async fetch(request) {
    const url = new URL(request.url);
    let relative;
    try {
      relative = decodeURIComponent(url.pathname.replace(/^\/assets\//, ''));
    } catch {
      return new Response('Bad request', { status: 400 });
    }
    const target = path.resolve(assetsDir, relative);
    if (!target.startsWith(assetsDir + path.sep)) return new Response('Not found', { status: 404 });
    try {
      const body = await readFile(target);
      return new Response(body, {
        status: 200,
        headers: {
          'Content-Type': MIME[path.extname(target)] || 'application/octet-stream',
          'Cache-Control': 'no-cache'
        }
      });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  }
};

const env = {
  DB: db,
  ASSETS: assets,
  AUTH_PEPPER: pepper,
  ROOM_ID: process.env.ROOM_ID || '',
  SITE_HOST: process.env.SITE_HOST || '',
  ALLOW_VIEWER_REGISTRATION: process.env.ALLOW_VIEWER_REGISTRATION || '1'
};

const server = http.createServer(async (req, res) => {
  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (Array.isArray(value)) value.forEach((v) => headers.append(key, v));
      else if (value !== undefined) headers.set(key, value);
    }
    const url = `http://${req.headers.host || `${host}:${port}`}${req.url}`;
    const request = new Request(url, {
      method: req.method,
      headers,
      body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body
    });
    const response = await worker.fetch(request, env);
    const out = Buffer.from(await response.arrayBuffer());
    res.statusCode = response.status;
    response.headers.forEach((value, key) => {
      if (key.toLowerCase() === 'set-cookie') return;
      res.setHeader(key, value);
    });
    const cookies = response.headers.getSetCookie ? response.headers.getSetCookie() : [];
    if (cookies.length) res.setHeader('Set-Cookie', cookies);
    res.end(out);
  } catch (err) {
    console.error(err);
    res.statusCode = 500;
    res.end('Internal Server Error');
  }
});

server.listen(port, host, () => {
  console.log('');
  console.log('  StreamerConnect · Cloudflare Workers 单主播本地版');
  console.log(`  地址: http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
  console.log(`  数据库: ${dataFile}`);
  if (pepper === 'local-dev-pepper-change-me') {
    console.log('  提示: 当前使用默认 AUTH_PEPPER，正式部署前务必更换。');
  }
  console.log('');
});

function shutdown() {
  server.close(() => {
    try {
      db.close();
    } catch {}
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
