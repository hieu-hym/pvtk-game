import { randomBytes, randomUUID, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
const derive = promisify(scrypt);
export const digest = value => createHash('sha256').update(value).digest('hex');
const lifetime = 7 * 86400_000;
const parameters = { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 };
let hashing = 0;
const waiting = [];
export class AuthError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export function validateCredentials(username, password) {
  if (typeof username !== 'string' || !/^[a-zA-Z0-9_]{3,32}$/.test(username)) {
    throw new AuthError(400, 'Tên tài khoản gồm 3–32 chữ cái, chữ số hoặc dấu gạch dưới.');
  }
  if (typeof password !== 'string' || password.length < 12 || password.length > 128) {
    throw new AuthError(400, 'Mật khẩu cần từ 12 đến 128 ký tự.');
  }
  return username.toLowerCase();
}
async function calculate(password, salt) {
  if (hashing >= 2) {
    if (waiting.length >= 32) throw new AuthError(503, 'Hệ thống đăng nhập đang bận. Vui lòng thử lại.');
    await new Promise(resolve => waiting.push(resolve));
  } else {
    hashing++;
  }
  try { return await derive(password, salt, 64, parameters); }
  finally {
    const next = waiting.shift();
    if (next) next();
    else hashing--;
  }
}
export async function passwordHash(password) {
  const salt = randomBytes(16).toString('hex');
  return `scrypt$${salt}$${(await calculate(password, salt)).toString('hex')}`;
}
export async function verifyPassword(password, stored) {
  const [, salt, expected] = (stored || `scrypt$${'0'.repeat(32)}$${'0'.repeat(128)}`).split('$');
  const computed = await calculate(password, salt);
  return timingSafeEqual(computed, Buffer.from(expected, 'hex')) && Boolean(stored);
}
export function sessionAccount(db, request) {
  const token = request.headers.get('cookie')?.split(';').map(v => v.trim()).find(v => v.startsWith('pvtk_session='))?.slice(13);
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  return db.sql.prepare(`SELECT a.* FROM local_sessions s JOIN local_accounts a ON a.id=s.account_id
    WHERE s.token_hash=? AND s.expires_at>?`).get(digest(token), Date.now()) ?? null;
}
function cookie(token, secure, maxAge = lifetime / 1000) {
  return `pvtk_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}
function limit(db, key, maximum) {
  const now = Date.now();
  const result = db.sql.prepare(`INSERT INTO local_auth_limits VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET
    attempts=CASE WHEN expires_at<=? THEN 1 ELSE attempts+1 END,
    expires_at=CASE WHEN expires_at<=? THEN excluded.expires_at ELSE expires_at END RETURNING attempts`).get(key, now + 900000, now, now);
  if (result.attempts > maximum) throw new AuthError(429, 'Quá nhiều lần thử. Vui lòng thử lại sau 15 phút.');
}
function issueSession(db, account, secure) {
  const token = randomBytes(32).toString('hex');
  db.sql.prepare('INSERT INTO local_sessions VALUES(?,?,?)').run(digest(token), account.id, Date.now() + lifetime);
  return Response.json({ ok: true, userId: account.id, username: account.username, role: account.role }, {
    headers: { 'Set-Cookie': cookie(token, secure), 'Cache-Control': 'no-store' },
  });
}
export async function handleAuth(request, db, { ip, secure, registration }) {
  const path = new URL(request.url).pathname;
  if (!path.startsWith('/auth/')) return null;
  if (request.method !== 'POST') throw new AuthError(405, 'Cần dùng phương thức POST.');
  if (!['/auth/register', '/auth/login', '/auth/logout', '/auth/password'].includes(path)) throw new AuthError(404, 'Đường dẫn không tồn tại.');
  const account = sessionAccount(db, request);
  if (path === '/auth/logout') {
    const token = request.headers.get('cookie')?.split(';').map(v => v.trim()).find(v => v.startsWith('pvtk_session='))?.slice(13);
    if (token) db.sql.prepare('DELETE FROM local_sessions WHERE token_hash=?').run(digest(token));
    return Response.json({ ok: true }, { headers: { 'Set-Cookie': cookie('', secure, 0), 'Cache-Control': 'no-store' } });
  }
  limit(db, 'ip:' + ip, 40);
  if (!request.headers.get('content-type')?.startsWith('application/json')) throw new AuthError(415, 'Cần gửi JSON.');
  let body;
  try { body = await request.json(); } catch { throw new AuthError(400, 'Dữ liệu không hợp lệ.'); }
  if (!body || typeof body !== 'object') throw new AuthError(400, 'Dữ liệu không hợp lệ.');
  if (path === '/auth/password') {
    if (!account) throw new AuthError(401, 'Cần đăng nhập.');
    validateCredentials(account.username, body.password);
    if (typeof body.currentPassword !== 'string' || body.currentPassword.length > 128 || !await verifyPassword(body.currentPassword, account.password_hash)) throw new AuthError(403, 'Mật khẩu hiện tại không đúng.');
    const hash = await passwordHash(body.password);
    db.transaction(() => {
      const updated = db.sql.prepare('UPDATE local_accounts SET password_hash=? WHERE id=? AND password_hash=?').run(hash, account.id, account.password_hash);
      if (!updated.changes) throw new AuthError(409, 'Tài khoản đã thay đổi. Hãy đăng nhập lại.');
      db.sql.prepare('DELETE FROM local_sessions WHERE account_id=?').run(account.id);
    });
    return issueSession(db, account, secure);
  }
  const username = validateCredentials(body.username, body.password);
  limit(db, 'user:' + username, 20);
  if (path === '/auth/login') {
    const user = db.sql.prepare('SELECT * FROM local_accounts WHERE username=?').get(username);
    if (!await verifyPassword(body.password, user?.password_hash)) throw new AuthError(401, 'Tên tài khoản hoặc mật khẩu không đúng.');
    // Kiểm tra lại sau bước băm bất đồng bộ để tránh phiên dùng mật khẩu vừa bị đổi.
    if (!db.sql.prepare('SELECT 1 FROM local_accounts WHERE id=? AND password_hash=?').get(user.id, user.password_hash)) throw new AuthError(401, 'Hãy đăng nhập lại.');
    return issueSession(db, user, secure);
  }
  if (!registration) throw new AuthError(403, 'Máy chủ đang đóng đăng ký.');
  if (body.claimCode !== undefined && (typeof body.claimCode !== 'string' || body.claimCode.length > 128)) throw new AuthError(400, 'Mã chuyển tài khoản không hợp lệ.');
  const hash = await passwordHash(body.password);
  const user = db.transaction(() => {
    if (db.sql.prepare('SELECT 1 FROM local_accounts WHERE username=?').get(username)) throw new AuthError(409, 'Tên tài khoản đã được sử dụng.');
    let id = randomUUID();
    if (body.claimCode) {
      const claim = db.sql.prepare('SELECT * FROM local_claims WHERE token_hash=? AND expires_at>?').get(digest(body.claimCode), Date.now());
      if (!claim || db.sql.prepare('SELECT 1 FROM local_accounts WHERE id=?').get(claim.user_id)) throw new AuthError(400, 'Mã chuyển tài khoản đã hết hạn hoặc đã sử dụng.');
      id = claim.user_id;
      db.sql.prepare('DELETE FROM local_claims WHERE token_hash=?').run(claim.token_hash);
    }
    db.sql.prepare('INSERT INTO local_accounts VALUES(?,?,?,?,?)').run(id, username, hash, 'player', Date.now());
    return { id, username, role: 'player' };
  });
  return issueSession(db, user, secure);
}
