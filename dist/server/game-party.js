const PRESENCE = '/api/game/presence';
const NEARBY = '/api/game/nearby';
const PARTY = '/api/game/party';
const FOLLOW = '/api/game/party-position';
const ACTIONS = new Set(['create', 'invite', 'request-join', 'accept', 'reject', 'leave', 'kick', 'transfer', 'disband', 'request-help', 'join-help']);
const EXPECTED_ACCOUNT = 'x-game-account';
const AUTH_ID = 'oai-authenticated-user-id';
export const PRESENCE_TTL = 30_000;
export const PLAYER_WIRE_BASE = 1_500_000_000;
export const MAX_PLAYER_ROW = 399_999_999; // Giữ dải 1.900.000.000 trở lên cho ID tạm trên bản đồ.
export const isPlayerWireId = value => Number.isSafeInteger(value) && value > PLAYER_WIRE_BASE
  && value <= PLAYER_WIRE_BASE + MAX_PLAYER_ROW;
const PARTY_TTL = 180_000;
const INVITE_TTL = 60_000;
const MAX_BODY = 2048;
export const TEAM_HELP_PREFIX = '<tro-giup:';
export const TEAM_HELP_TTL = 180_000; // Thời gian chờ cầu viện của APK.
const MAX_HELP_PLAYER = 2_147_483_647 - 1_500_000_000;
const idPattern = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/;
const ownId = value => Number.isInteger(value) && value > 0 && value <= 2147483647;
const changed = result => result.meta.changes > 0;
const publicFields = `p.id, p.name, p.level, p.job, p.sex, p.race, p.icon1, p.icon2, p.icon3, p.map_id AS mapId, p.x, p.y,
  CASE WHEN p.character_no BETWEEN 1 AND ${MAX_PLAYER_ROW} THEN p.character_no + ${PLAYER_WIRE_BASE} END AS wireId`;

export function isSharedMap(mapId) {
  return ownId(mapId) && mapId !== 1000 && mapId !== 3090 && mapId < 10_000;
}

class PartyError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const fail = (status, code, message) => { throw new PartyError(status, code, message); };

function json(payload, status = 200, headers = {}) {
  return Response.json(payload, {
    status,
    headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', ...headers },
  });
}

async function readBody(request) {
  if (request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    fail(415, 'invalid_content_type', 'Yêu cầu phải dùng JSON.');
  }
  if (!request.body) fail(400, 'invalid_request', 'Yêu cầu không hợp lệ.');
  const reader = request.body.getReader();
  const bytes = new Uint8Array(MAX_BODY);
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (total + value.byteLength > bytes.length) {
        void reader.cancel().catch(() => {});
        fail(413, 'request_too_large', 'Yêu cầu quá lớn.');
      }
      bytes.set(value, total);
      total += value.byteLength;
    }
    const data = JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(bytes.subarray(0, total)));
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch (error) {
    if (error instanceof PartyError) throw error;
  } finally {
    reader.releaseLock();
  }
  fail(400, 'invalid_request', 'Yêu cầu không hợp lệ.');
}

export async function roleRecord(db, userId, roleId) {
  if (!ownId(roleId)) return null;
  const row = await db.prepare('SELECT revision, save_json FROM game_saves WHERE user_id = ?').bind(userId).first();
  if (!row) return null;
  const save = JSON.parse(row.save_json);
  const role = save.characters?.find(role => role.id === roleId &&
    save.accounts?.some(account => account.id === role.accountId));
  return role ? { role, revision: row.revision, save } : null;
}

export async function ownedRole(db, userId, roleId, identityOnly = false) {
  // Nhịp thư/chiến đấu chỉ cần định danh, không tải toàn bộ túi đồ của tài khoản.
  if (identityOnly) {
    if (!ownId(roleId)) return null;
    return db.prepare(`SELECT json_extract(role.value,'$.id') id,json_extract(role.value,'$.name') name
      FROM game_saves saved,json_each(saved.save_json,'$.characters') role
      WHERE saved.user_id=? AND json_extract(role.value,'$.id')=?
      AND EXISTS(SELECT 1 FROM json_each(saved.save_json,'$.accounts') account
        WHERE json_extract(account.value,'$.id')=json_extract(role.value,'$.accountId')) LIMIT 1`)
      .bind(userId,roleId).first();
  }
  return (await roleRecord(db, userId, roleId))?.role ?? null;
}

const presenceFields = ['id', 'name', 'level', 'job', 'sex', 'race', 'icon1', 'icon2', 'icon3', 'mapId', 'x', 'y']
  .map(key => {
    const field = `json_extract(role.value, '$.${key}')`;
    return (key.startsWith('icon') ? `CAST(${field} AS TEXT)` : field) + ' AS ' + key;
  }).join(', ');

async function presenceRecord(db, userId, roleId) {
  // Nhịp bản đồ chỉ đọc thông tin hiển thị của đúng nhân vật đang kết nối.
  const row = await db.prepare(`SELECT saved.revision, ${presenceFields} FROM game_saves saved,
    json_each(saved.save_json, '$.characters') role
    WHERE saved.user_id = ? AND json_extract(role.value, '$.id') = ?
      AND EXISTS (SELECT 1 FROM json_each(saved.save_json, '$.accounts') account
        WHERE json_extract(account.value, '$.id') = json_extract(role.value, '$.accountId')) LIMIT 1`)
    .bind(userId, roleId).first();
  return row && { role: row, revision: row.revision };
}

export async function activePlayer(db, userId, roleId, now = Date.now()) {
  return db.prepare('SELECT * FROM game_players WHERE user_id = ? AND role_id = ? AND seen_at > ?')
    .bind(userId, roleId, now - PRESENCE_TTL).first();
}

function coordinates(role) {
  const position = value => Number.isInteger(value) && value >= 0 && value <= 255;
  if (!ownId(role.mapId) || !position(role.x) || !position(role.y)) {
    fail(409, 'invalid_saved_location', 'Chưa nhận được vị trí hợp lệ của nhân vật.');
  }
  return [role.mapId, role.x, role.y];
}

function icon(value) {
  const text = String(value);
  return /^-?\d{1,20}$/.test(text) && BigInt(text) >= -9223372036854775808n &&
    BigInt(text) <= 18446744073709551615n ? text : '0';
}

// Ba mã hình sau khi mặc đồ chỉ thuộc bảng hiển thị người chơi trên bản đồ.
function readAppearance(value) {
  if (!Array.isArray(value) || value.length !== 3) return null;
  return value.every(part => typeof part === 'string' && icon(part) === part) && BigInt(value[0]) !== 0n
    ? value : null;
}

// Giữ đội hình và bảng ải khi thành viên mất kết nối giữa trận.
const activeBattle = playerId => `EXISTS (SELECT 1 FROM game_battle_members member
  JOIN game_battle_matches battle ON battle.id = member.match_id
  WHERE member.user_id IN (SELECT user_id FROM game_players WHERE id = ${playerId}) AND battle.status = 'active'
    AND min(battle.expires_at, coalesce(CASE WHEN json_type(battle.state_json, '$.entry') = 'object'
      THEN json_extract(battle.state_json, '$.deadline') END, battle.expires_at)) > ?)`;

async function refresh(db, userId, { role, revision }, now, appearance) {
  const [mapId, x, y] = coordinates(role);
  const icons = appearance ?? [icon(role.icon1), icon(role.icon2), icon(role.icon3)];
  const updateIcons = appearance ? 'icon1 = excluded.icon1, icon2 = excluded.icon2, icon3 = excluded.icon3,'
    : '';
  const sameRevision = 'EXISTS (SELECT 1 FROM game_saves WHERE user_id = ? AND revision = ?)';
  const otherRoles = `SELECT player.id FROM game_players player WHERE user_id = ?
    AND (role_id <> ? OR seen_at <= ?) AND NOT ${activeBattle('player.id')} AND ${sameRevision}`;
  const stale = now - PARTY_TTL;
  const otherRoleValues = [userId, role.id, stale, now, userId, revision];
  // Nhân vật đang hoạt động một mình trên tài khoản không có đội cũ cần dọn.
  const samePlayer = `AND EXISTS (SELECT 1 FROM game_players WHERE user_id = ? AND role_id = ? AND seen_at > ?)
    AND NOT EXISTS (SELECT 1 FROM game_players WHERE user_id = ? AND role_id <> ?)`;
  const upsert = currentOnly => db.prepare(`INSERT INTO game_players
      (id, user_id, role_id, name, level, job, sex, race, icon1, icon2, icon3, map_id, x, y, shared_map, seen_at)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${sameRevision} ${currentOnly ? samePlayer : ''}
      ON CONFLICT (user_id, role_id) DO UPDATE SET
        name = excluded.name, level = excluded.level, job = excluded.job, sex = excluded.sex,
        race = excluded.race, ${updateIcons}
        map_id = excluded.map_id, x = excluded.x, y = excluded.y, shared_map = excluded.shared_map,
        seen_at = excluded.seen_at`).bind(crypto.randomUUID(), userId, role.id,
      role.name, role.level, Number.isInteger(role.job) ? role.job : 1,
      role.sex === 1 ? 1 : 0, Number.isInteger(role.race) ? role.race : 1,
      ...icons, mapId, x, y, Number(isSharedMap(mapId)), now, userId, revision,
      ...(currentOnly ? [userId, role.id, stale, userId, role.id] : []));
  if (changed(await upsert(true).run())) return true;
  const result = await db.batch([
    db.prepare('DELETE FROM game_parties WHERE leader_id IN (' + otherRoles + ')').bind(...otherRoleValues),
    db.prepare('DELETE FROM game_party_members WHERE player_id IN (' + otherRoles + ')').bind(...otherRoleValues),
    db.prepare(`DELETE FROM game_party_invites WHERE sender_id IN (${otherRoles}) OR recipient_id IN (${otherRoles})`)
      .bind(...otherRoleValues, ...otherRoleValues),
    db.prepare('UPDATE game_players SET seen_at = 0 WHERE user_id = ? AND role_id <> ? AND seen_at <> 0 AND ' + sameRevision)
      .bind(userId, role.id, userId, revision),
    upsert(false),
  ]);
  return changed(result.at(-1));
}

const maintenanceChecks = new WeakMap();
async function prune(db, now) {
  const prior = maintenanceChecks.get(db);
  if (prior && now >= prior.at && now < prior.at + 10_000) return prior.pending;
  const entry = { at: now, pending: null };
  entry.pending = pruneDatabase(db, now).catch(error => {
    if (maintenanceChecks.get(db) === entry) maintenanceChecks.delete(db);
    throw error;
  });
  maintenanceChecks.set(db, entry);
  return entry.pending;
}
async function pruneDatabase(db, now) {
  const permit = await db.prepare('UPDATE game_party_maintenance SET next_at = ? WHERE id = 1 AND next_at <= ?')
    .bind(now + 30_000, now).run();
  if (!changed(permit)) return;
  const idle = `SELECT player.id FROM game_players player WHERE player.seen_at <= ?
    AND NOT ${activeBattle('player.id')}`;
  await db.batch([
    db.prepare('DELETE FROM game_party_invites WHERE expires_at <= ?').bind(now),
    db.prepare(`DELETE FROM game_parties WHERE leader_id IN (${idle})`).bind(now - PARTY_TTL, now),
    db.prepare(`DELETE FROM game_party_members WHERE player_id IN (${idle})`).bind(now - PARTY_TTL, now),
  ]);
}

function publicPlayer(info) {
  const { id, character_no, name, level, job, sex, race, icon1, icon2, icon3, map_id: mapId, x, y } = info;
  const wireId = PLAYER_WIRE_BASE + character_no;
  return { id, wireId, name, level, job, sex, race, icon1, icon2, icon3, mapId, x, y };
}

const partyForPlayer = `SELECT p.id, p.leader_id AS leaderId, p.follow_epoch AS followEpoch FROM game_parties p
  JOIN game_party_members m ON m.party_id = p.id WHERE m.player_id = ?`;

async function followTrail(db, partyId, self, members, leaderId, now, epoch) {
  const leader = members.find(member => member.id === leaderId);
  if (!self.shared_map || !leader?.online || !isSharedMap(leader.mapId) || self.map_id === leader.mapId || self.id === leaderId) return null;
  const row = await db.prepare(`SELECT json_extract(role.value, '$.partyTravel') AS trail, member.joined_at AS joinedAt
    FROM game_players leader JOIN game_saves saved ON saved.user_id = leader.user_id
    JOIN json_each(saved.save_json, '$.characters') role ON json_extract(role.value, '$.id') = leader.role_id
    JOIN game_parties party ON party.id = ? AND party.leader_id = leader.id
    JOIN game_party_members member ON member.party_id = party.id AND member.player_id = ?
    WHERE leader.id = ? AND leader.seen_at > ? AND leader.map_id = ?
      AND json_type(role.value, '$.partyTravel') = 'object' LIMIT 1`)
    .bind(partyId, self.id, leaderId, now - PRESENCE_TTL, leader.mapId).first();
  return recentPartyTrail(row?.trail, partyId, leader.mapId, now, epoch, self.map_id, row?.joinedAt);
}

export function recentPartyTrail(trail, partyId, leaderMap, now, epoch, fromMap, joinedAt) {
  if (typeof trail !== 'string' || trail.length > 65536) return null;
  let value;
  try { value = JSON.parse(trail); } catch { return null; }
  const { partyId: observed, hops } = value ?? {};
  if (observed !== partyId || !Array.isArray(hops) || !hops.length || hops.length > 512 ||
      hops.at(-1)?.mapId !== leaderMap) return null;
  const tile = value => Number.isInteger(value) && value >= 0 && value <= 255;
  const exits = new Map();
  const since = Math.max(epoch ?? 0, joinedAt ?? 0);
  for (const [index, hop] of hops.entries()) {
    if (!Number.isSafeInteger(hop?.at) || hop.at < since || hop.at >= now + 10_000) continue;
    if (!isSharedMap(hop.fromMap) || !isSharedMap(hop.mapId) || hop.fromMap === hop.mapId ||
        !tile(hop.x) || !tile(hop.y) ||
        !(hop.npcId === null || Number.isInteger(hop.npcId) && hop.npcId >= 0 && hop.npcId <= 65535) ||
        (hop.travel !== undefined && !(hop.travel === true && hop.npcId === null)) ||
        (hop.guideId !== undefined && !(hop.npcId === null && !hop.travel && Number.isInteger(hop.guideId) && hop.guideId > 0 && hop.guideId <= 65535)) ||
        (hop.questPhase !== undefined && !(hop.guideId !== undefined && ['accept', 'submit'].includes(hop.questPhase)))) return null;
    exits.set(hop.fromMap, { hop, index });
  }
  // Lần ra cuối của mỗi bản đồ cho phép theo cả khi đội trưởng đã quay lại một ngã rẽ.
  const path = [];
  let map = fromMap ?? exits.keys().next().value, previous = -1;
  while (map !== leaderMap) {
    const exit = exits.get(map);
    if (!exit || exit.index <= previous) return null;
    const { mapId, x, y, npcId, travel, guideId, questPhase } = exit.hop;
    path.push({ fromMap:map, mapId, x, y, npcId, ...(travel && {travel}), ...(guideId && {guideId}), ...(questPhase && {questPhase}) });
    map = mapId;
    previous = exit.index;
  }
  return path.length ? path : null;
}

async function partyState(db, self, now) {
  const selected = await db.prepare(`${partyForPlayer}
    AND EXISTS (SELECT 1 FROM game_players leader WHERE leader.id = p.leader_id
      AND (leader.seen_at > ? OR ${activeBattle('leader.id')}))`)
    .bind(self.id, now - PARTY_TTL, now).first();
  if (!selected) return null;
  const { results } = await db.prepare(`SELECT ${publicFields}, p.seen_at > ? AS online
    FROM game_players p JOIN game_party_members m ON m.player_id = p.id
    WHERE m.party_id = ? ORDER BY m.joined_at, p.id`).bind(now - PRESENCE_TTL, selected.id).all();
  const members = results.map(row => ({ ...row, online: !!row.online }));
  const trail = await followTrail(db, selected.id, self, members, selected.leaderId, now, selected.followEpoch);
  return { ...selected, members, ...(trail && { followTrail: trail }) };
}

async function discovery(db, self, now) {
  return self.shared_map ? (await db.prepare(`SELECT ${publicFields}, party.id AS partyId, party.leader_id AS partyLeaderId
    FROM game_players p LEFT JOIN game_party_members pm ON pm.player_id = p.id
    LEFT JOIN game_parties party ON party.id = pm.party_id
    WHERE p.id <> ? AND p.user_id <> ? AND p.map_id = ? AND p.shared_map = 1
      AND p.seen_at > ? ORDER BY max(abs(p.x - ?), abs(p.y - ?)), p.seen_at DESC, p.id LIMIT 60`)
    .bind(self.id, self.user_id, self.map_id, now - PRESENCE_TTL, self.x, self.y).all()).results : [];
}

async function state(db, self, now) {
  const [players, party, invitations, progress] = await Promise.all([
    discovery(db, self, now),
    partyState(db, self, now),
    db.prepare(`SELECT i.id, i.party_id AS partyId,
      CASE i.join_request WHEN 1 THEN recipient.id ELSE sender.id END AS senderId,
      CASE i.join_request WHEN 1 THEN recipient.name ELSE sender.name END AS name,
      i.join_request AS joinRequest, i.expires_at AS expiresAt
      FROM game_party_invites i JOIN game_players sender ON sender.id = i.sender_id
      JOIN game_parties party ON party.id = i.party_id AND party.leader_id = i.sender_id
      JOIN game_players recipient ON recipient.id = i.recipient_id
      WHERE (i.join_request = 0 AND i.recipient_id = ? OR i.join_request = 1 AND i.sender_id = ?)
        AND i.expires_at > ? AND sender.seen_at > ? AND recipient.seen_at > ?
        AND sender.shared_map = 1 AND recipient.shared_map = 1 AND sender.map_id = recipient.map_id
        AND NOT ${activeBattle('sender.id')} AND NOT ${activeBattle('recipient.id')}
      ORDER BY i.expires_at DESC, i.id LIMIT 30`).bind(self.id, self.id, now, now - PRESENCE_TTL, now - PRESENCE_TTL, now, now).all(),
    db.prepare(`SELECT revision FROM game_inventory_receipts WHERE user_id = ? AND role_id = ?
      ORDER BY revision DESC LIMIT 1`).bind(self.user_id, self.role_id).first(),
  ]);
  return { self: publicPlayer(self), players, party, invites: invitations.results, serverTime: now,
    progressRevision: progress?.revision ?? 0 };
}

function createTeam(db, id, self, now, guard = '', guardValues = []) {
  return [
    db.prepare(`INSERT OR IGNORE INTO game_parties (id, leader_id, created_at)
      SELECT ?, player.id, ? FROM game_players player WHERE player.id = ? AND player.seen_at > ?
      AND NOT EXISTS (SELECT 1 FROM game_party_members WHERE player_id = player.id) ${guard}`)
      .bind(id, now, self.id, now - PRESENCE_TTL, ...guardValues),
    db.prepare(`INSERT OR IGNORE INTO game_party_members (player_id, party_id, joined_at)
      SELECT leader_id, id, ? FROM game_parties WHERE id = ?`).bind(now, id),
  ];
}

const sameRoom = `sender.user_id <> recipient.user_id AND sender.shared_map = 1 AND recipient.shared_map = 1
  AND sender.map_id = recipient.map_id AND sender.seen_at > ? AND recipient.seen_at > ?`;

// Mời lại không thay mã của lời mời đang hiển thị trên máy người nhận.
async function invite(db, self, target, now) {
  if (target === self.id || typeof target !== 'string' || !idPattern.test(target)) {
    fail(400, 'invalid_target', 'Hãy chọn một người chơi khác.');
  }
  const cutoff = now - PRESENCE_TTL;
  const peer = await db.prepare(`SELECT 1 AS available FROM game_players sender, game_players recipient
    WHERE sender.id = ? AND recipient.id = ? AND ${sameRoom}`).bind(self.id, target, cutoff, cutoff).first();
  if (!peer) fail(404, 'player_unavailable', 'Người chơi không còn ở cùng bản đồ.');
  const current = await db.prepare(partyForPlayer).bind(self.id).first();
  if (current && current.leaderId !== self.id) fail(403, 'leader_required', 'Chỉ trưởng đội mới được mời người chơi.');
  if (await db.prepare('SELECT 1 AS present FROM game_party_members WHERE player_id = ?').bind(target).first()) {
    fail(409, 'target_in_party', 'Người chơi đã vào một tổ đội.');
  }
  if (current && await db.prepare(`SELECT 1 AS pending FROM game_party_invites
      WHERE party_id = ? AND sender_id = ? AND recipient_id = ? AND join_request = 0 AND expires_at > ?`)
      .bind(current.id,self.id,target,now).first()) return;
  if (self.last_invite_at > now - 1000) fail(429, 'invite_cooldown', 'Hãy đợi một giây trước khi gửi lời mời tiếp.');
  const team = crypto.randomUUID();
  const invitation = crypto.randomUUID();
  const teamGuard = `AND EXISTS (SELECT 1 FROM game_players sender, game_players recipient
    WHERE sender.id = player.id AND recipient.id = ? AND ${sameRoom}
      AND NOT ${activeBattle('sender.id')} AND NOT ${activeBattle('recipient.id')})`;
  const results = await db.batch([
    ...createTeam(db, team, self, now, teamGuard, [target, cutoff, cutoff, now, now]),
    db.prepare(`INSERT INTO game_party_invites (id, party_id, sender_id, recipient_id, expires_at)
      SELECT ?, party.id, sender.id, recipient.id, ? FROM game_players sender, game_players recipient
      JOIN game_parties party ON party.leader_id = sender.id
      JOIN game_party_members member ON member.party_id = party.id AND member.player_id = sender.id
      WHERE sender.id = ? AND recipient.id = ? AND ${sameRoom}
        AND NOT ${activeBattle('sender.id')} AND NOT ${activeBattle('recipient.id')}
        AND sender.last_invite_at <= ?
        AND NOT EXISTS (SELECT 1 FROM game_party_members WHERE player_id = recipient.id)
        AND (SELECT COUNT(*) FROM game_party_members WHERE party_id = party.id) < 5
      ON CONFLICT (party_id, recipient_id) DO UPDATE SET
        id = CASE WHEN game_party_invites.join_request = 0 AND game_party_invites.expires_at > excluded.expires_at - ${INVITE_TTL}
          THEN game_party_invites.id ELSE excluded.id END,
        sender_id = excluded.sender_id, expires_at = excluded.expires_at, join_request = 0`)
      .bind(invitation, now + INVITE_TTL, self.id, target, cutoff, cutoff, now, now, now - 1000),
    db.prepare(`UPDATE game_players SET last_invite_at = ? WHERE id = ?
      AND EXISTS (SELECT 1 FROM game_party_invites WHERE sender_id = ? AND recipient_id = ? AND expires_at = ?)`).bind(now, self.id, self.id, target, now + INVITE_TTL),
    db.prepare(`DELETE FROM game_parties WHERE id = ?
      AND NOT EXISTS (SELECT 1 FROM game_party_invites WHERE party_id = ?)`).bind(team, team),
  ]);
  if (!changed(results[2])) fail(409, 'invite_not_sent', 'Tổ đội đã đầy hoặc người chơi không còn nhận được lời mời.');
}

async function requestJoin(db, self, target, now) {
  if (target === self.id || typeof target !== 'string' || !idPattern.test(target)) {
    fail(400, 'invalid_target', 'Hãy chọn đội trưởng đang ở cùng bản đồ.');
  }
  const id = crypto.randomUUID(), cutoff = now - PRESENCE_TTL;
  const targetTeam = await db.prepare(partyForPlayer).bind(target).first();
  if (!targetTeam) {
    fail(409, 'target_has_no_party', 'Người chơi chưa có tổ đội. Hãy dùng Mời vào đội.');
  }
  // Xin vào đội từ hồ sơ đội viên vẫn phải gửi đến đúng đội trưởng.
  target = targetTeam.leaderId;
  const result = await db.batch([
    db.prepare(`INSERT INTO game_party_invites (id, party_id, sender_id, recipient_id, expires_at, join_request)
      SELECT ?, party.id, sender.id, recipient.id, ?, 1
      FROM game_players sender JOIN game_parties party ON party.leader_id = sender.id, game_players recipient
      WHERE sender.id = ? AND recipient.id = ? AND ${sameRoom}
        AND recipient.last_invite_at <= ?
        AND NOT ${activeBattle('sender.id')} AND NOT ${activeBattle('recipient.id')}
        AND NOT EXISTS (SELECT 1 FROM game_party_members WHERE player_id = recipient.id)
        AND (SELECT COUNT(*) FROM game_party_members WHERE party_id = party.id) < 5
      ON CONFLICT (party_id, recipient_id) DO UPDATE SET
        id = CASE WHEN game_party_invites.join_request = 1 AND game_party_invites.expires_at > excluded.expires_at - ${INVITE_TTL}
          THEN game_party_invites.id ELSE excluded.id END, sender_id = excluded.sender_id,
        expires_at = excluded.expires_at, join_request = 1
      WHERE game_party_invites.join_request = 1 OR game_party_invites.expires_at <= ?`)
      .bind(id, now + INVITE_TTL, target, self.id, cutoff, cutoff, now - 1000, now, now, now),
    db.prepare(`UPDATE game_players SET last_invite_at = ? WHERE id = ?
      AND EXISTS (SELECT 1 FROM game_party_invites WHERE sender_id = ? AND recipient_id = ? AND expires_at = ?)`).bind(now, self.id, target, self.id, now + INVITE_TTL),
  ]);
  if (!changed(result[0])) fail(409, 'join_not_sent', 'Đội trưởng chưa thể nhận yêu cầu hoặc đã có lời mời vào đội.');
}

async function respond(db, self, action, inviteId, now) {
  if (typeof inviteId !== 'string' || !idPattern.test(inviteId)) {
    fail(400, 'invalid_invite', 'Lời mời tổ đội không hợp lệ.');
  }
  const reader = `(join_request = 0 AND recipient_id = ? OR join_request = 1 AND sender_id = ?)`;
  if (action === 'reject') {
    await db.prepare(`DELETE FROM game_party_invites WHERE id = ? AND ${reader}`).bind(inviteId, self.id, self.id).run();
    return;
  }
  const result = await db.batch([
    db.prepare(`INSERT OR IGNORE INTO game_party_members (player_id, party_id, joined_at)
      SELECT recipient.id, party.id, ? FROM game_party_invites invite
      JOIN game_parties party ON party.id = invite.party_id AND party.leader_id = invite.sender_id
      JOIN game_players sender ON sender.id = invite.sender_id
      JOIN game_players recipient ON recipient.id = invite.recipient_id
      WHERE invite.id = ? AND (invite.join_request = 0 AND recipient.id = ? OR invite.join_request = 1 AND sender.id = ?)
        AND invite.expires_at > ? AND ${sameRoom}
        AND NOT ${activeBattle('sender.id')} AND NOT ${activeBattle('recipient.id')}
        AND NOT EXISTS (SELECT 1 FROM game_party_members WHERE player_id = recipient.id)
        AND (SELECT COUNT(*) FROM game_party_members WHERE party_id = party.id) < 5`)
      .bind(now, inviteId, self.id, self.id, now, now - PRESENCE_TTL, now - PRESENCE_TTL, now, now),
    db.prepare(`DELETE FROM game_party_invites WHERE recipient_id IN (
      SELECT i.recipient_id FROM game_party_invites i JOIN game_party_members m ON m.player_id = i.recipient_id
      WHERE i.id = ? AND (i.join_request = 0 AND i.recipient_id = ? OR i.join_request = 1 AND i.sender_id = ?))`)
      .bind(inviteId, self.id, self.id),
  ]);
  if (!changed(result[0])) fail(409, 'invite_unavailable', 'Lời mời không còn hiệu lực hoặc tổ đội đã đầy.');
}

async function requestHelp(db, self, role, missionId, now) {
  if (missionId !== 0 && (!ownId(missionId) || !role.quests?.active?.[missionId]?.official)) {
    fail(409, 'help_mission_unavailable', 'Nhân vật chưa nhận nhiệm vụ này.');
  }
  if (!self.shared_map) fail(409, 'help_unavailable', 'Bản đồ này chưa thể cầu viện.');
  const current = await db.prepare(partyForPlayer).bind(self.id).first();
  if (current && current.leaderId !== self.id) fail(403, 'leader_required', 'Chỉ trưởng đội mới được cầu viện.');
  const team = crypto.randomUUID();
  const nonce = crypto.randomUUID();
  const kind = missionId > 0 ? 1 : 0;
  const message = kind ? 'Đang cần đồng đội hỗ trợ nhiệm vụ.' : 'Đang cần đồng đội hỗ trợ đánh quái.';
  const cutoff = now - TEAM_HELP_TTL;
  const mark = `${TEAM_HELP_PREFIX}%:${kind}>%`;
  const results = await db.batch([
    ...createTeam(db, team, self, now, `AND player.shared_map = 1 AND NOT ${activeBattle('player.id')}`, [now]),
    // Chỉ máy chủ tạo được dấu hiệu cầu viện; kênh chat thường từ chối dấu ngoặc nhọn.
    db.prepare(`INSERT INTO game_chat_messages (sender_id, nonce, channel, room, body, sent_at)
      SELECT sender.id, ?, 2, CAST(sender.map_id AS TEXT), ? || p.id || ? || ?, ?
      FROM game_players sender JOIN game_parties p ON p.leader_id = sender.id
      JOIN game_party_members m ON m.party_id = p.id AND m.player_id = sender.id
      WHERE sender.id = ? AND sender.shared_map = 1 AND sender.seen_at > ? AND sender.character_no <= ?
        AND NOT ${activeBattle('sender.id')}
        AND (SELECT COUNT(*) FROM game_party_members WHERE party_id = p.id) < 5
        AND NOT EXISTS (SELECT 1 FROM game_chat_messages help JOIN game_players author ON author.id = help.sender_id
          WHERE author.user_id = sender.user_id AND help.body LIKE ? AND help.sent_at > ?)`)
      .bind(nonce, TEAM_HELP_PREFIX, `:${kind}>`, message, now, self.id, now - PRESENCE_TTL, MAX_HELP_PLAYER, now, mark, cutoff),
    db.prepare(`DELETE FROM game_parties WHERE id = ?
      AND NOT EXISTS (SELECT 1 FROM game_chat_messages WHERE sender_id = ? AND nonce = ?)`).bind(team, self.id, nonce),
  ]);
  if (changed(results[2])) return;
  const recent = await db.prepare(`SELECT 1 AS latest FROM game_chat_messages help JOIN game_players author ON author.id = help.sender_id
    WHERE author.user_id = ? AND help.body LIKE ? AND help.sent_at > ? LIMIT 1`).bind(self.user_id, mark, cutoff).first();
  if (recent) fail(429, 'help_cooldown', 'Cần chờ 3 phút trước khi cầu viện lại.');
  fail(409, 'help_unavailable', 'Đội đã đủ người hoặc không thể cầu viện lúc này.');
}

async function joinHelp(db, self, senderId, now) {
  if (!ownId(senderId) || senderId > MAX_HELP_PLAYER) fail(400, 'invalid_target', 'Người cầu viện không hợp lệ.');
  const cutoff = now - PRESENCE_TTL;
  const results = await db.batch([
    db.prepare(`INSERT OR IGNORE INTO game_party_members (player_id, party_id, joined_at)
      SELECT recipient.id, p.id, ? FROM game_players sender, game_players recipient
      JOIN game_parties p ON p.leader_id = sender.id
      WHERE sender.character_no = ? AND recipient.id = ? AND ${sameRoom}
        AND NOT ${activeBattle('sender.id')} AND NOT ${activeBattle('recipient.id')}
        AND NOT EXISTS (SELECT 1 FROM game_party_members WHERE player_id = recipient.id)
        AND (SELECT COUNT(*) FROM game_party_members WHERE party_id = p.id) < 5
        AND EXISTS (SELECT 1 FROM game_chat_messages help WHERE help.sender_id = sender.id
          AND help.channel = 2 AND help.room = CAST(sender.map_id AS TEXT) AND help.sent_at > ?
          AND help.body LIKE ? || p.id || ':%')`)
      .bind(now, senderId, self.id, cutoff, cutoff, now, now, now - TEAM_HELP_TTL, TEAM_HELP_PREFIX),
    db.prepare(`DELETE FROM game_party_invites WHERE recipient_id = ?
      AND EXISTS (SELECT 1 FROM game_party_members WHERE player_id = ?)`).bind(self.id, self.id),
  ]);
  if (!changed(results[0])) fail(409, 'help_unavailable', 'Lời cầu viện đã hết hiệu lực hoặc đội đã đủ người.');
}

async function changeParty(db, self, body, now, role) {
  const { action, targetId, inviteId } = body;
  if (!ACTIONS.has(action)) fail(400, 'invalid_action', 'Thao tác tổ đội không hợp lệ.');
  const busy = await db.prepare(`SELECT 1 AS busy WHERE ${activeBattle('?')}`).bind(self.id, now).first();
  if (busy) fail(409, 'player_busy', 'Tổ đội đang trong trận chiến.');
  if (action === 'request-help') return requestHelp(db, self, role, body.missionId, now);
  if (action === 'join-help') return joinHelp(db, self, body.sender, now);
  if (action === 'invite') return invite(db, self, targetId, now);
  if (action === 'request-join') return requestJoin(db, self, targetId, now);
  if (action === 'accept' || action === 'reject') return respond(db, self, action, inviteId, now);
  if (action === 'create') {
    await db.batch(createTeam(db, crypto.randomUUID(), self, now, `AND NOT ${activeBattle('player.id')}`, [now]));
    return;
  }
  if (action === 'leave') {
    // Khi trưởng đội rời đi, đội được giải tán trừ khi đã chuyển quyền.
    await db.batch([
      db.prepare(`DELETE FROM game_parties WHERE leader_id = ? AND NOT ${activeBattle('game_parties.leader_id')}`).bind(self.id, now),
      db.prepare(`DELETE FROM game_party_members WHERE player_id = ? AND NOT ${activeBattle('game_party_members.player_id')}`).bind(self.id, now),
    ]);
    return;
  }
  const team = await db.prepare(partyForPlayer).bind(self.id).first();
  if (!team || team.leaderId !== self.id) fail(403, 'leader_required', 'Chỉ trưởng đội mới được thực hiện thao tác này.');
  if (action === 'disband') {
    const result = await db.prepare(`DELETE FROM game_parties WHERE id = ? AND leader_id = ?
      AND NOT ${activeBattle('game_parties.leader_id')}`).bind(team.id, self.id, now).run();
    if (!changed(result)) fail(409, 'party_changed', 'Tổ đội hoặc trưởng đội đã thay đổi.');
    return;
  }
  if (typeof targetId !== 'string' || !idPattern.test(targetId) || targetId === self.id) {
    fail(400, 'invalid_target', 'Hãy chọn một thành viên khác.');
  }
  const result = action === 'kick'
    ? await db.prepare(`DELETE FROM game_party_members WHERE player_id = ? AND party_id = ?
      AND EXISTS (SELECT 1 FROM game_parties WHERE id = ? AND leader_id = ? AND NOT ${activeBattle('game_parties.leader_id')})`)
      .bind(targetId, team.id, team.id, self.id, now).run()
    : await db.prepare(`UPDATE game_parties SET leader_id = ? WHERE id = ? AND leader_id = ?
      AND NOT ${activeBattle('game_parties.leader_id')}
      AND EXISTS (SELECT 1 FROM game_party_members m JOIN game_players p ON p.id = m.player_id
        WHERE m.party_id = ? AND m.player_id = ? AND p.seen_at > ?)`)
      .bind(targetId, team.id, self.id, now, team.id, targetId, now - PRESENCE_TTL).run();
  if (!changed(result)) fail(409, 'party_changed', action === 'transfer'
    ? 'Chỉ có thể giao quyền cho thành viên còn trực tuyến trong đội.'
    : 'Thành viên hoặc trưởng đội đã thay đổi.');
}

async function leaderPosition(db, userId, roleId, now) {
  // Chỉ đọc một hàng vị trí. Bảng hiện diện đã được cập nhật khi ghi bước chân.
  return db.prepare(`SELECT team.id AS partyId, team.follow_epoch AS epoch,
      team.follow_sequence AS sequence, leader.id, leader.map_id AS mapId, leader.x, leader.y
    FROM game_players self JOIN game_party_members member ON member.player_id=self.id
    JOIN game_parties team ON team.id=member.party_id
    JOIN game_players leader ON leader.id=team.leader_id
    WHERE self.user_id=? AND self.role_id=? AND self.seen_at>? AND leader.seen_at>?
      AND self.id<>leader.id AND self.shared_map=1 AND leader.shared_map=1`)
    .bind(userId, roleId, now-PRESENCE_TTL, now-PRESENCE_TTL).first();
}

export async function handlePartyApi(request, env) {
  const url = new URL(request.url);
  if (![PRESENCE, NEARBY, PARTY, FOLLOW].includes(url.pathname)) return null;
  const userId = request.headers.get(AUTH_ID);
  if (!userId || userId.length > 512) return json({ code: 'authentication_required' }, 401);
  const required = request.headers.get(EXPECTED_ACCOUNT);
  if (required !== null && required !== userId) return json({ code: 'account_changed' }, 409);
  const post = request.method === 'POST';
  const allowed = url.pathname === PRESENCE ? 'POST' : [NEARBY, FOLLOW].includes(url.pathname) ? 'GET' : 'GET, POST';
  if (!allowed.split(', ').includes(request.method)) return json({ code: 'method_not_allowed' }, 405, { Allow: allowed });
  if (post && request.headers.get('Origin') !== url.origin) return json({ code: 'invalid_origin' }, 403);
  try {
    const body = post ? await readBody(request) : { roleId: Number(url.searchParams.get('roleId')) };
    const { roleId } = body;
    if (!ownId(roleId)) fail(400, 'invalid_role', 'Nhân vật không hợp lệ.');
    const db = env.DB;
    if (url.pathname === FOLLOW) {
      const leader = await leaderPosition(db, userId, roleId, Date.now());
      return json({ leader: leader ?? null });
    }
    const readRecord = url.pathname === PARTY && post ? roleRecord : presenceRecord;
    let record = await readRecord(db, userId, roleId);
    if (!record) fail(403, 'role_not_owned', 'Nhân vật không thuộc tài khoản đang đăng nhập.');
    const now = Date.now();
    if (url.pathname === PRESENCE) {
      const appearance = readAppearance(body.appearance);
      await prune(db, now);
      if (!await refresh(db, userId, record, now, appearance)) {
        record = await readRecord(db, userId, roleId);
        if (!record || !await refresh(db, userId, record, now, appearance)) {
          fail(409, 'save_changed', 'Bản lưu vừa thay đổi. Hãy thử lại.');
        }
      }
    }
    const self = await activePlayer(db, userId, roleId, now);
    if (!self) fail(409, 'presence_required', 'Hãy vào bản đồ để mở chức năng tổ đội.');
    if (url.pathname === PARTY && post) {
      await prune(db, now);
      await changeParty(db, self, body, now, record.role);
    }
    return json(await state(db, self, now));
  } catch (error) {
    if (error instanceof PartyError) return json({ code: error.code, error: error.message }, error.status);
    return json({ code: 'multiplayer_unavailable', error: 'Máy chủ tổ đội đang bận. Hãy thử lại.' }, 503);
  }
}
