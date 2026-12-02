import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { resolve, extname, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL, fileURLToPath } from 'node:url';
import worker from '../dist/server/index.js';
import { openDatabase } from './database.mjs';
import { handleAuth, sessionAccount, AuthError } from './auth.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const assetRoot = resolve(root, 'dist/client');
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

export async function assets(request) {
  if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 });
  let filename;
  try { filename = resolve(assetRoot, '.' + decodeURIComponent(new URL(request.url).pathname)); }
  catch { return new Response(null, { status: 400 }); }
  if (!filename.startsWith(assetRoot + sep)) return new Response(null, { status: 404 });
  let info;
  try { info = await stat(filename); } catch { return new Response(null, { status: 404 }); }
  if (!info.isFile()) return new Response(null, { status: 404 });
  const headers = new Headers({ 'Content-Type': mime[extname(filename)] || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=3600' });
  let start = 0, end = info.size - 1, status = 200;
  const range = request.headers.get('range');
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match || (!match[1] && !match[2])) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${info.size}` } });
    if (!match[1]) start = Math.max(0, info.size - Number(match[2]));
    else { start = Number(match[1]); if (match[2]) end = Math.min(end, Number(match[2])); }
    if (start > end || start >= info.size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${info.size}` } });
    headers.set('Content-Range', `bytes ${start}-${end}/${info.size}`);
    status = 206;
  }
  headers.set('Content-Length', String(Math.max(0, end - start + 1)));
  const body = request.method === 'HEAD' || !info.size ? null : Readable.toWeb(createReadStream(filename, { start, end }));
  return new Response(body, { status, headers });
}
export function createApp({ db, origin, registration = true, trustProxy = false }) {
  const canonical = new URL(origin);
  if (canonical.origin !== origin || (!['https:', 'http:'].includes(canonical.protocol))) throw new Error('PUBLIC_ORIGIN phải là một origin HTTP/HTTPS.');
  if (canonical.protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(canonical.hostname)) throw new Error('Địa chỉ công khai cần HTTPS.');
  db.sql.prepare('SELECT id FROM local_accounts LIMIT 0').all();
  const env = { DB: db, ASSETS: { fetch: assets }, GAME_ADMIN_EMAILS: 'admin@pvtk.local', GAME_MAINTENANCE: '0' };
  return http.createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (incoming, outgoing) => {
    try {
      const url = new URL(incoming.url, origin);
      if (url.origin !== origin) throw new AuthError(400, 'Địa chỉ không hợp lệ.');
      const headers = new Headers();
      for (const [key, value] of Object.entries(incoming.headers)) {
        // Chỉ danh tính xác minh bằng phiên nội bộ mới được chuyển tới engine.
        if (key.startsWith('oai-') || ['host', 'connection', 'transfer-encoding', 'content-length'].includes(key)) continue;
        if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(',') : value);
      }
      const method = incoming.method || 'GET';
      if (!['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'PATCH'].includes(method)) throw new AuthError(405, 'Phương thức không hỗ trợ.');
      if (!['GET', 'HEAD'].includes(method) && headers.get('origin') !== origin) throw new AuthError(403, 'Nguồn yêu cầu không hợp lệ.');
      const chunks = [];
      let size = 0;
      const maximum = url.pathname.startsWith('/auth/') ? 4096 : 1100000;
      for await (const chunk of incoming) {
        size += chunk.length;
        if (size > maximum) throw new AuthError(413, 'Dữ liệu quá lớn.');
        chunks.push(chunk);
      }
      const request = new Request(url, { method, headers, ...size ? { body: Buffer.concat(chunks) } : {} });
      const account = sessionAccount(db, request);
      if (account) {
        request.headers.set('OAI-Authenticated-User-Id', account.id);
        request.headers.set('OAI-Authenticated-User-Email', account.role === 'admin' ? 'admin@pvtk.local' : 'player@pvtk.local');
      }
      let ip = incoming.socket.remoteAddress || 'unknown';
      if (trustProxy) ip = incoming.headers['x-real-ip'] || ip;
      let response = await handleAuth(request, db, { ip: String(ip), secure: canonical.protocol === 'https:', registration });
      if (!response && ['/', '/index.html', '/login', '/register', '/account', '/logout', '/signin-with-chatgpt', '/signout-with-chatgpt'].includes(url.pathname)) {
        const page = await readFile(new URL('./login.html', import.meta.url), 'utf8');
        response = new Response(page, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" } });
      }
      response ??= await worker.fetch(request, env);
      const responseHeaders = Object.fromEntries(response.headers);
      responseHeaders['X-Content-Type-Options'] = 'nosniff';
      responseHeaders['X-Frame-Options'] = 'DENY';
      responseHeaders['Referrer-Policy'] = 'same-origin';
      outgoing.writeHead(response.status, responseHeaders);
      if (method === 'HEAD' || !response.body) outgoing.end();
      else await pipeline(Readable.fromWeb(response.body), outgoing);
    } catch (error) {
      if (outgoing.headersSent) { outgoing.destroy(); return; }
      const status = error instanceof AuthError ? error.status : 500;
      if (status === 500) console.error('Request failed', error.code || error.name);
      outgoing.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      outgoing.end(JSON.stringify({ error: status === 500 ? 'Máy chủ gặp lỗi.' : error.message }));
    }
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const db = openDatabase(process.env.DB_PATH || resolve(root, 'data/game.sqlite'));
  const server = createApp({ db, origin: process.env.PUBLIC_ORIGIN || '', registration: process.env.REGISTRATION_OPEN !== '0', trustProxy: process.env.TRUST_PROXY === '1' });
  const cleanup = setInterval(() => {
    const now = Date.now();
    db.sql.prepare('DELETE FROM local_sessions WHERE expires_at<=?').run(now);
    db.sql.prepare('DELETE FROM local_claims WHERE expires_at<=?').run(now);
    db.sql.prepare('DELETE FROM local_auth_limits WHERE expires_at<=?').run(now);
  }, 60000).unref();
  server.listen(Number(process.env.PORT || 3000), '127.0.0.1', () => console.log('PVTK server ready'));
  function stop() { clearInterval(cleanup); server.close(() => { db.close(); process.exit(0); }); }
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
