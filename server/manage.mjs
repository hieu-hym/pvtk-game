import { readFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomUUID } from 'node:crypto';
import readline from 'node:readline';
import { openDatabase, installAuthentication } from './database.mjs';
import { passwordHash, validateCredentials, digest } from './auth.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const filename = resolve(process.env.DB_PATH || root + 'data/game.sqlite');
const [command, name, argument] = process.argv.slice(2);
async function readPassword() {
  if (!process.stdin.isTTY) return readFileSync(0, 'utf8').replace(/\r?\n$/, '');
  process.stdout.write('Mật khẩu (12–128 ký tự, nhập ẩn): ');
  readline.emitKeypressEvents(process.stdin);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  return new Promise((resolvePassword, reject) => {
    let value = '';
    function done(error) {
      process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.removeListener('keypress', keypress);
      process.stdout.write('\n');
      if (error) reject(error); else resolvePassword(value);
    }
    function keypress(text, key = {}) {
      if (key.ctrl && key.name === 'c') { done(new Error('Đã hủy.')); return; }
      if (key.name === 'return') { done(); return; }
      if (key.name === 'backspace') value = value.slice(0, -1);
      else if (!key.ctrl && !key.meta && text && value.length < 128) value += text;
    }
    process.stdin.on('keypress', keypress);
  });
}
let db;
try {
  if (command === 'init-new') {
    if (existsSync(filename)) throw new Error('Tệp dữ liệu đã tồn tại.');
    mkdirSync(dirname(filename), { recursive: true, mode: 0o700 });
    db = openDatabase(filename);
    db.transaction(() => {
      for (const file of readdirSync(root + 'drizzle').filter(v => v.endsWith('.sql')).sort()) db.sql.exec(readFileSync(root + 'drizzle/' + file, 'utf8'));
    });
    installAuthentication(db);
    console.log('Đã tạo cơ sở dữ liệu trống.');
  } else {
    if (!existsSync(filename)) throw new Error('Chưa có dữ liệu. Cần nhập bản sao máy chủ hoặc khởi tạo cơ sở dữ liệu mới.');
    db = openDatabase(filename);
    if (command === 'attach-auth') {
      for (const table of ['game_saves', 'game_players', 'game_native_mail', 'game_admin_actions', 'game_character_sequence']) {
        if (!db.sql.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table)) throw new Error('Thiếu bảng dữ liệu ' + table);
      }
      if (db.sql.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' || db.sql.prepare('PRAGMA foreign_key_check').all().length) throw new Error('Dữ liệu chưa đạt kiểm tra toàn vẹn.');
      installAuthentication(db);
      console.log('Đã thêm đăng nhập riêng vào dữ liệu hiện có.');
    } else if (command === 'create-admin') {
      const password = await readPassword();
      const username = validateCredentials(name, password);
      const hash = await passwordHash(password);
      const id = argument || randomUUID();
      db.transaction(() => {
        if (argument && !db.sql.prepare('SELECT 1 FROM game_saves WHERE user_id=?').get(id)) throw new Error('ID tài khoản cũ không tồn tại.');
        db.sql.prepare('INSERT INTO local_accounts VALUES(?,?,?,?,?)').run(id, username, hash, 'admin', Date.now());
        db.sql.prepare('DELETE FROM local_claims WHERE user_id=?').run(id);
      });
      console.log('Đã tạo tài khoản quản trị ' + username);
    } else if (command === 'reset-password') {
      const password = await readPassword();
      const username = validateCredentials(name, password);
      const hash = await passwordHash(password);
      db.transaction(() => {
        const user = db.sql.prepare('SELECT id FROM local_accounts WHERE username=?').get(username);
        if (!user) throw new Error('Tài khoản không tồn tại.');
        db.sql.prepare('UPDATE local_accounts SET password_hash=? WHERE id=?').run(hash, user.id);
        db.sql.prepare('DELETE FROM local_sessions WHERE account_id=?').run(user.id);
      });
      console.log('Đã đổi mật khẩu và kết thúc các phiên cũ.');
    } else if (command === 'claim-code') {
      if (!name || !db.sql.prepare('SELECT 1 FROM game_saves WHERE user_id=?').get(name)) throw new Error('ID tài khoản cũ không tồn tại.');
      if (db.sql.prepare('SELECT 1 FROM local_accounts WHERE id=?').get(name)) throw new Error('Tài khoản đã được chuyển.');
      const token = randomBytes(32).toString('hex');
      db.sql.prepare('INSERT INTO local_claims VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET token_hash=excluded.token_hash,expires_at=excluded.expires_at').run(digest(token), name, Date.now() + 86400000);
      console.log(token);
    } else if (command === 'role') {
      if (!['admin', 'player'].includes(argument)) throw new Error('Quyền phải là admin hoặc player.');
      db.transaction(() => {
        const user = db.sql.prepare('SELECT * FROM local_accounts WHERE username=?').get(String(name).toLowerCase());
        if (!user) throw new Error('Tài khoản không tồn tại.');
        if (user.role === 'admin' && argument === 'player' && db.sql.prepare("SELECT COUNT(*) n FROM local_accounts WHERE role='admin'").get().n === 1) throw new Error('Cần ít nhất một tài khoản quản trị.');
        db.sql.prepare('UPDATE local_accounts SET role=? WHERE id=?').run(argument, user.id);
        db.sql.prepare('DELETE FROM local_sessions WHERE account_id=?').run(user.id);
      });
      console.log('Đã cập nhật quyền và kết thúc phiên cũ.');
    } else {
      throw new Error('Lệnh hỗ trợ: init-new, attach-auth, create-admin USERNAME [OLD_ID], reset-password USERNAME, claim-code OLD_ID, role USERNAME admin|player');
    }
  }
} catch (error) { console.error(error.message); process.exitCode = 1; }
finally { db?.close(); }
