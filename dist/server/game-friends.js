import { retiredItem } from './retired-items.js';
const FRIENDS = '/api/game/friends';
const PLAYER = '/api/game/player';
const UUID = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/;
const WIRE_BASE = 1_500_000_000;
const MAX_WIRE_ID = 1_899_999_999; // Mã 1.900.000.000 trở lên dành cho mô hình Lân cận.
const MAX_PLAYER_ROW = MAX_WIRE_ID - WIRE_BASE;
const MAX_ID = 2_147_483_647;
const MAX_BYTES = 1024;
const LIMIT = 50; // Giới hạn bạn bè ban đầu theo APK 0023.
const EQUIP_SLOTS = 30; // Ô trang bị nhân vật trong APK 0033.
const PUBLIC_FIELDS = 'p.id, p.character_no AS rowId, p.name, p.level, p.job, p.sex, p.race, p.icon1, p.icon2, p.icon3, p.seen_at AS seenAt';
const INT16_FIELDS = ['durability', 'upgradeAscensionStar', 'upgradeStar', 'ascensionStar', 'star', 'enchantPower1',
  'enchantPowerValue1', 'enchantPower2', 'enchantPowerValue2', 'enchantLevel', 'socketCapacity'];
const PET_BYTES = ['level', 'grow', 'comprehension', 'cp', 'growLevel', 'attackType', 'attackTimes', 'job', 'grade', 'vipLevel'];
const PET_SHORTS = ['hit', 'attackMin', 'attackMax', 'headIcon'];
const PET_INTS = ['hp', 'mp', 'exp', 'sp'];
const PANEL_FIELDS = ('COMBATPOINT STR CON AGI ILT WIS HPMAX MPMAX ATK_STR_NEARBY ATK_STR_RANGE ATK_AGI_NEARBY ATK_AGI_RANGE ATK_MAGIC ATK_MIN ATK_MAX ATK_TIME DEF_STR_NEARBY DEF_STR_RANGE DEF_AGI_NEARBY DEF_AGI_RANGE DEF_MAGIC DEF_FIELD HIT_RATE HIT_MAGIC DODGE CRITICAL BLOCK INSIGHT WIL SPEED BRK_ARMOR MAGIC_PENETRATION TOUGH IGNORE_BACK IGNORE_MAGIC_BACK IGNORE_BLOCK IGNORE_INSIGHT IGNORE_WIL IGNORE_TOUCH FORCE_HIT LIFE_ABSORPTION MANA_ABSORPTION HEAL_RECOVERY MANA_RECOVERY').split(' ');

class FriendError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function fail(status, code, message) {
  throw new FriendError(status, code, message);
}

function json(body, status = 200, otherHeaders = {}) {
  const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', ...otherHeaders };
  return Response.json(body, { status, headers });
}

function unavailable() {
  fail(404, 'player_unavailable', 'Không tìm thấy nhân vật được phép xem.');
}

async function readBody(request) {
  if (!request.body || request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    fail(415, 'invalid_content_type', 'Yêu cầu phải dùng JSON.');
  }
  const reader = request.body.getReader();
  const bytes = new Uint8Array(MAX_BYTES);
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (length + value.byteLength > MAX_BYTES) {
        void reader.cancel().catch(() => {});
        fail(413, 'request_too_large', 'Yêu cầu quá lớn.');
      }
      bytes.set(value, length);
      length += value.byteLength;
    }
    const body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length)));
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch (error) {
    if (error instanceof FriendError) throw error;
  } finally {
    reader.releaseLock();
  }
  fail(400, 'invalid_request', 'Yêu cầu kết bạn không hợp lệ.');
}

const validUuid = value => typeof value === 'string' && UUID.test(value);
const int = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
const isSavedRole = alias => `EXISTS (SELECT 1 FROM game_saves saved, json_each(saved.save_json, '$.characters') role
  WHERE saved.user_id = ${alias}.user_id AND json_extract(role.value, '$.id') = ${alias}.role_id)`;

function playerFields({ id, rowId, name, level, job, sex, race, icon1, icon2, icon3, seenAt }, cutoff) {
  const visibleName = name.replace(/[<>\x00-\x1f\x7f]|\/[cip]/ig, '').trim() || 'Người chơi';
  return { id, wireId: WIRE_BASE + rowId, name: visibleName, level, job, sex, race, icon1, icon2, icon3, online: seenAt > cutoff };
}

function targetSelector(data, allowName) {
  const keys = ['targetId', 'targetWireId', 'targetRoleId', 'targetName'].filter(key => data[key] !== undefined);
  if (keys.length === 1) {
    const key = keys[0];
    const value = data[key];
    if (key === 'targetId' && validUuid(value)) return { field: 'p.id', value };
    if (key === 'targetWireId' && int(value, WIRE_BASE + 1, MAX_WIRE_ID)) return { field: 'p.character_no', value: value - WIRE_BASE };
    if (key === 'targetRoleId' && int(value, 1, WIRE_BASE - 1)) return { field: 'p.role_id', value };
    if (allowName && key === 'targetName' && typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 16) {
      return { field: 'p.name', value: value.trim() };
    }
  }
  fail(400, 'invalid_target', 'Hãy chọn một nhân vật hợp lệ.');
}

async function list(db, self, cutoff) {
  const state = { friends: [], incoming: [], outgoing: [], blocked: [] };
  if (!self) return state;
  const { results } = await db.prepare(`SELECT ${PUBLIC_FIELDS}, link.id AS relationId,
    link.requested_by AS requestedBy, link.accepted_at AS acceptedAt, setting.remark, p.map_id AS mapId, p.shared_map AS sharedMap
    FROM game_friend_links link JOIN game_players p
      ON p.id = CASE WHEN link.player_low = ? THEN link.player_high ELSE link.player_low END
    LEFT JOIN game_contact_settings setting ON setting.owner_id = ? AND setting.peer_id = p.id
    WHERE (link.player_low = ? OR link.player_high = ?) AND ${isSavedRole('p')}
      AND p.character_no BETWEEN 1 AND ?
    ORDER BY p.seen_at > ? DESC, p.name COLLATE NOCASE, p.id`)
    .bind(self.id, self.id, self.id, self.id, MAX_PLAYER_ROW, cutoff).all();
  for (const row of results) {
    const type = row.acceptedAt !== null ? 'friends' : row.requestedBy === self.id ? 'outgoing' : 'incoming';
    const contact = { relationId: row.relationId, remark: row.remark ?? '', ...playerFields(row, cutoff) };
    if (type === 'friends' && contact.online && row.sharedMap === 1) contact.mapId = row.mapId;
    state[type].push(contact);
  }
  const blocked = await db.prepare(`SELECT ${PUBLIC_FIELDS} FROM game_contact_settings c
    JOIN game_players p ON p.id = c.peer_id WHERE c.owner_id = ? AND c.blocked = 1
    AND ${isSavedRole('p')} ORDER BY p.name COLLATE NOCASE, p.id`).bind(self.id).all();
  state.blocked = blocked.results.map(row => playerFields(row, cutoff));
  return state;
}

const lowHigh = (self, peer) => self < peer ? [self, peer] : [peer, self];
const linkByPair = (db, self, peer) => db.prepare(`SELECT id, requested_by AS requestedBy, accepted_at AS acceptedAt
  FROM game_friend_links WHERE player_low = ? AND player_high = ?`).bind(...lowHigh(self, peer)).first();
const linkCount = (test, owner) => `(SELECT COUNT(*) FROM game_friend_links entries WHERE (${owner}) AND ${test})`;
const acceptedCount = linkCount('entries.accepted_at IS NOT NULL', 'entries.player_low = ? OR entries.player_high = ?');
const outgoingCount = linkCount('entries.accepted_at IS NULL', 'entries.requested_by = ?');
const incomingCount = linkCount('entries.accepted_at IS NULL',
  '(entries.player_low = ? OR entries.player_high = ?) AND entries.requested_by <> ?');

// Dùng mã nhân vật trực tuyến cho cả danh sách chặn và ghi chú riêng.
async function contactSetting(db, self, data) {
  const { field, value } = targetSelector(data, true);
  const { results } = await db.prepare(`SELECT p.id FROM game_players p WHERE ${field} = ?
    AND p.user_id <> ? AND p.character_no BETWEEN 1 AND ? AND ${isSavedRole('p')} LIMIT 2`)
    .bind(value, self.user_id, MAX_PLAYER_ROW).all();
  if (results.length > 1) fail(409, 'ambiguous_target', 'Có nhiều nhân vật trùng tên. Hãy chọn theo mã nhân vật.');
  const peer = results[0]?.id;
  if (!peer) unavailable();
  if (data.action === 'block') {
    await db.batch([
      db.prepare(`INSERT INTO game_contact_settings(owner_id,peer_id,blocked) VALUES(?,?,1)
        ON CONFLICT(owner_id,peer_id) DO UPDATE SET blocked=1`).bind(self.id, peer),
      db.prepare('DELETE FROM game_friend_links WHERE player_low=? AND player_high=? AND accepted_at IS NULL')
        .bind(...lowHigh(self.id, peer)),
    ]);
    return;
  }
  if (data.action === 'unblock') {
    await db.batch([
      db.prepare('UPDATE game_contact_settings SET blocked=0 WHERE owner_id=? AND peer_id=?').bind(self.id, peer),
      db.prepare("DELETE FROM game_contact_settings WHERE owner_id=? AND peer_id=? AND blocked=0 AND remark=''").bind(self.id, peer),
    ]);
    return;
  }
  const remark = data.remark;
  if (typeof remark !== 'string' || /[\x00-\x1f\x7f]/.test(remark) ||
      Array.from(remark).reduce((width, ch) => width + (ch.charCodeAt(0) > 127 ? 2 : 1), 0) > 14)
    fail(400, 'invalid_remark', 'Ghi chú vượt giới hạn của danh bạ.');
  const result = await db.prepare(`INSERT INTO game_contact_settings(owner_id,peer_id,remark)
    SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM game_friend_links WHERE player_low=? AND player_high=? AND accepted_at IS NOT NULL)
    ON CONFLICT(owner_id,peer_id) DO UPDATE SET remark=excluded.remark`).bind(self.id, peer, remark, ...lowHigh(self.id, peer)).run();
  if (!result.meta.changes) fail(409, 'friend_request_unavailable', 'Nhân vật này không còn trong danh sách bạn bè.');
}

async function requestFriend(db, self, data, now) {
  const { field, value } = targetSelector(data, true);
  const { results } = await db.prepare(`SELECT p.id FROM game_players p
    WHERE ${field} = ? AND p.user_id <> ? AND p.character_no BETWEEN 1 AND ? AND ${isSavedRole('p')} LIMIT 2`)
    .bind(value, self.user_id, MAX_PLAYER_ROW).all();
  if (results.length > 1) fail(409, 'ambiguous_target', 'Có nhiều nhân vật trùng tên. Hãy chọn theo mã nhân vật.');
  const peer = results[0]?.id;
  if (!peer) unavailable();
  if (await linkByPair(db, self.id, peer)) return;
  const result = await db.prepare(`INSERT OR IGNORE INTO game_friend_links
      (id, player_low, player_high, requested_by, requested_at)
    SELECT ?, ?, ?, sender.id, ? FROM game_players sender, game_players recipient
    WHERE sender.id = ? AND recipient.id = ? AND sender.user_id <> recipient.user_id
      AND ${isSavedRole('sender')} AND ${isSavedRole('recipient')}
      AND NOT EXISTS(SELECT 1 FROM game_contact_settings c WHERE c.owner_id=recipient.id AND c.peer_id=sender.id AND c.blocked=1)
      AND ${acceptedCount} < ? AND ${acceptedCount} < ?
      AND ${outgoingCount} < ? AND ${incomingCount} < ?`)
    .bind(crypto.randomUUID(), ...lowHigh(self.id, peer), now, self.id, peer,
      self.id, self.id, LIMIT, peer, peer, LIMIT, self.id, LIMIT, peer, peer, peer, LIMIT).run();
  if (result.meta.changes || await linkByPair(db, self.id, peer)) return;
  if (await db.prepare('SELECT 1 FROM game_contact_settings WHERE owner_id=? AND peer_id=? AND blocked=1').bind(peer,self.id).first()) unavailable();
  fail(409, 'friend_limit', 'Danh sách bạn bè hoặc lời mời đã đầy.');
}

async function accept(db, self, peer, relationId, now) {
  const pair = lowHigh(self, peer);
  const existing = await linkByPair(db, self, peer);
  if (existing?.id !== relationId || existing.requestedBy !== peer) {
    fail(409, 'friend_request_unavailable', 'Lời mời kết bạn không còn hiệu lực.');
  }
  if (existing.acceptedAt !== null) return;
  const result = await db.prepare(`UPDATE game_friend_links SET accepted_at = ?
    WHERE id = ? AND player_low = ? AND player_high = ? AND accepted_at IS NULL AND requested_by = ?
      AND ${acceptedCount} < ? AND ${acceptedCount} < ?
      AND EXISTS (SELECT 1 FROM game_players p WHERE p.id = ? AND ${isSavedRole('p')})
      AND EXISTS (SELECT 1 FROM game_players p WHERE p.id = ? AND ${isSavedRole('p')})`)
    .bind(now, relationId, ...pair, peer, self, self, LIMIT, peer, peer, LIMIT, self, peer).run();
  if (result.meta.changes) return;
  const updated = await linkByPair(db, self, peer);
  if (updated?.id !== relationId) fail(409, 'friend_request_unavailable', 'Lời mời kết bạn không còn hiệu lực.');
  if (updated.acceptedAt !== null) return;
  fail(409, 'friend_limit', 'Danh sách bạn bè đã đầy.');
}

async function change(db, self, data, now) {
  if (data.action === 'request') return requestFriend(db, self, data, now);
  if (['block', 'unblock', 'remark'].includes(data.action)) return contactSetting(db, self, data);
  const { targetId, relationId, action } = data;
  if (!validUuid(targetId) || !validUuid(relationId) || targetId === self.id) {
    fail(400, 'invalid_target', 'Yêu cầu kết bạn không hợp lệ.');
  }
  if (action === 'accept') return accept(db, self.id, targetId, relationId, now);
  const conditions = {
    remove: ['accepted_at IS NOT NULL'],
    decline: ['accepted_at IS NULL AND requested_by = ?', targetId],
    cancel: ['accepted_at IS NULL AND requested_by = ?', self.id],
  };
  if (typeof action !== 'string' || !Object.hasOwn(conditions, action)) {
    fail(400, 'invalid_request', 'Thao tác kết bạn không hợp lệ.');
  }
  const [condition, ...parameters] = conditions[action];
  await db.prepare(`DELETE FROM game_friend_links
    WHERE id = ? AND player_low = ? AND player_high = ? AND ${condition}`)
    .bind(relationId, ...lowHigh(self.id, targetId), ...parameters).run();
}

function publicGear(item) {
  const gear = { slot: item.slot, itemId: item.itemId };
  for (const key of INT16_FIELDS) if (int(item[key], -32_768, 32_767)) gear[key] = item[key];
  if (int(item.durability, 0, MAX_ID)) gear.durability = item.durability;
  if (int(item.illusionItemId, 1, MAX_ID) && !retiredItem(item.illusionItemId)) gear.illusionItemId = item.illusionItemId;
  if (int(item.boxExpiresAt, 1, Number.MAX_SAFE_INTEGER)) gear.boxExpiresAt = item.boxExpiresAt;
  if (item.bound) gear.bound = true;
  if (item.gemBroken) gear.gemBroken = true;
  if (Array.isArray(item.gems)) gear.gems = item.gems.filter(gem => int(gem?.itemId, 1, 65_535) && int(gem?.quantity, 1, 30))
    .slice(0, 30).map(({ itemId, quantity }) => ({ itemId, quantity }));
  if (int(item.combinedSkill?.id, 1, 32_767) && int(item.combinedSkill.level, 1, 127)) {
    gear.combinedSkill = { id: item.combinedSkill.id, level: item.combinedSkill.level };
  }
  if (int(item.enchantment?.itemId, 1, MAX_ID)) gear.enchantment = { itemId: item.enchantment.itemId };
  for (const field of ['affixes', 'upgradeAffixes']) {
    const valid = Object.entries(item[field] ?? {}).filter(([key, value]) => /^power[1-7]$|^bindPower[12]$/.test(key) &&
      int(value?.power, 1, 32_767) && int(value.value, -32_768, 32_767));
    if (valid.length) gear[field] = Object.fromEntries(valid.map(([key, { power, value }]) => [key, { power, value }]));
  }
  return gear;
}

// Hồ sơ chỉ trả dữ liệu hiển thị của thú cưng xuất chiến.
function publicPet(role) {
  const item = role.inventory.find(item => item.slot === 1 && item.pet && int(item.itemId, 1, MAX_ID));
  const pet = item?.pet;
  if (typeof pet?.name !== 'string' || !Array.isArray(pet.baseStats) || pet.baseStats.length !== 5 ||
      !int(pet.level, 1, 127) || !/^\d{1,18}$/.test(String(pet.uid)) ||
      !/^\d{1,18}$/.test(String(pet.icon))) return null;
  const shown = { name: pet.name.slice(0, 64), uid: String(pet.uid), icon: String(pet.icon),
    baseStats: pet.baseStats.map(value => int(value, 0, 32_767) ? value : 0),
    bornStatus: /^\d{1,18}$/.test(String(pet.bornStatus)) ? String(pet.bornStatus) : '0',
    expiresAt: int(pet.expiresAt, 0, Number.MAX_SAFE_INTEGER) ? pet.expiresAt : 0,
    model: int(pet.model, -1, MAX_ID) ? pet.model : -1,
    eggId: int(pet.eggId, 1, MAX_ID) ? pet.eggId : item.itemId };
  for (const [fields, min, max] of [[PET_BYTES, 0, 255], [PET_SHORTS, 0, 65_535], [PET_INTS, 0, MAX_ID]]) {
    for (const key of fields) shown[key] = int(pet[key], min, max) ? pet[key] : 0;
  }
  return { slot: 1, itemId: item.itemId, bound: !!item.bound, pet: shown };
}

function publicProfile(role) {
  const equippedSlots = new Map();
  for (const item of role.inventory) {
    if (item.pet || retiredItem(item.itemId) || equippedSlots.has(item.slot) || !int(item.slot, 0, EQUIP_SLOTS - 1) || !int(item.itemId, 1, MAX_ID)) continue;
    equippedSlots.set(item.slot, publicGear(item));
  }
  const equipment = [...equippedSlots.values()].sort((left, right) => left.slot - right.slot);
  const panel = Object.fromEntries(PANEL_FIELDS.filter(key => int(role.publicPanel?.[key], 0, MAX_ID))
    .map(key => [key, role.publicPanel[key]]));
  const baseStats = role.baseStats.map(value => Math.max(0, Math.min(32_767, value)));
  // Hồ sơ lấy mặt và tóc từ cùng bản lưu với các ô đồ, kể cả trước nhịp đồng bộ bản đồ.
  const baseAppearance = [role.icon1, role.icon2, role.icon3].map((value, index) => {
    const text = String(value);
    if ((typeof value === 'string' || Number.isSafeInteger(value)) && /^-?\d{1,20}$/.test(text)) {
      const bits = BigInt(text);
      if (bits >= -(1n << 63n) && bits < (1n << 64n) && (index || bits !== 0n)) return text;
    }
    return index ? '0' : role.sex === 1 ? '2240667' : '2236552';
  });
  const titleId = int(role.titleId, 0, 32767) ? role.titleId : -1;
  const importedTitle = titleId >= 0 && role.importedTitle?.id === titleId && typeof role.importedTitle.name === 'string'
    ? { id: titleId, name: role.importedTitle.name.slice(0, 120) } : undefined;
  return { level2: int(role.level2, 0, 127) ? role.level2 : 0, baseStats, equipment, panel, pet: publicPet(role), baseAppearance,
    titleId, ...(importedTitle && { importedTitle }), killCount: int(role.killCount,0,MAX_ID) ? role.killCount : (int(role.battles?.wins,0,MAX_ID) ? role.battles.wins : 0),
    Pkwincount: int(role.Pkwincount,0,MAX_ID) ? role.Pkwincount : 0,
    Pklosecount: int(role.Pklosecount,0,MAX_ID) ? role.Pklosecount : 0,
    hp: int(role.hp, 0, MAX_ID) ? role.hp : 0, mp: int(role.mp, 0, MAX_ID) ? role.mp : 0 };
}

async function profile(db, party, self, url, cutoff) {
  const targetId = url.searchParams.get('targetId') ?? undefined;
  const wireId = url.searchParams.get('targetWireId');
  const targetWireId = wireId === null ? undefined : /^\d{10}$/.test(wireId) ? Number(wireId) : NaN;
  const rawRoleId = url.searchParams.get('targetRoleId');
  const targetRoleId = rawRoleId === null ? undefined : /^\d{1,10}$/.test(rawRoleId) ? Number(rawRoleId) : NaN;
  const { field, value } = targetSelector({ targetId, targetWireId, targetRoleId }, false);
  if (!self) unavailable();
  const matches = await db.prepare(`SELECT ${PUBLIC_FIELDS}, p.user_id AS userId, p.role_id AS roleId, saved.revision
    FROM game_players p JOIN game_saves saved ON saved.user_id = p.user_id WHERE ${field} = ? AND p.character_no BETWEEN 1 AND ?
      AND (p.id = ? OR EXISTS (SELECT 1 FROM game_players viewer WHERE viewer.id = ?
        AND viewer.seen_at > ? AND p.seen_at > ? AND p.shared_map = 1 AND viewer.shared_map = 1 AND viewer.map_id = p.map_id)
      OR EXISTS (SELECT 1 FROM game_friend_links link WHERE link.accepted_at IS NOT NULL
        AND link.player_low = min(?, p.id) AND link.player_high = max(?, p.id))
      OR EXISTS (SELECT 1 FROM game_chat_messages chat WHERE chat.sender_id=p.id AND chat.sent_at>?
        AND (chat.channel=1 OR chat.channel=2 AND chat.room=(SELECT map_id FROM game_players WHERE id=?)))
      OR EXISTS (SELECT 1 FROM game_private_chat_messages pm WHERE pm.sent_at>? AND
        (pm.sender_id=p.id AND pm.recipient_id=? OR pm.recipient_id=p.id AND pm.sender_id=?)))
      AND NOT EXISTS(SELECT 1 FROM game_contact_settings blocked WHERE blocked.owner_id=p.id AND blocked.peer_id=? AND blocked.blocked=1)
      LIMIT 2`)
    .bind(value, MAX_PLAYER_ROW, self.id, self.id, cutoff, cutoff, self.id, self.id,
      cutoff - 15*60_000, self.id, cutoff - 15*60_000, self.id, self.id, self.id).all();
  if (matches.results.length > 1) fail(409,'ambiguous_target','ID bản cũ bị trùng. Hãy dùng ID trực tuyến trong Menu.');
  const target=matches.results[0];
  if (!target) unavailable();
  const contact = playerFields(target, cutoff);
  const revision = url.searchParams.get('revision');
  if (revision !== null && revision === String(target.revision) && contact.online) return { unchanged: true };
  const record = await party.roleRecord(db, target.userId, target.roleId);
  if (!record) unavailable();
  return { player: { ...contact, revision: record.revision, ...publicProfile(record.role) } };
}

export function createFriendHandler({ party, clock = Date.now }) {
  return async function handleFriends(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== FRIENDS && url.pathname !== PLAYER) return null;
    const allowed = url.pathname === FRIENDS ? ['GET', 'POST'] : ['GET'];
    if (!allowed.includes(request.method)) return json({ code: 'method_not_allowed' }, 405, { Allow: allowed.join(', ') });
    const userId = request.headers.get('OAI-Authenticated-User-Id');
    if (!userId || userId.length > 512) return json({ code: 'authentication_required' }, 401);
    if (request.headers.get('X-Game-Account') !== userId) return json({ code: 'account_changed' }, 409);
    const rawRole = request.headers.get('X-Game-Role') ?? '';
    const roleId = Number(rawRole);
    if (!/^\d{1,10}$/.test(rawRole) || !int(roleId, 1, MAX_ID)) return json({ code: 'invalid_role' }, 400);
    try {
      const db = env.DB;
      if (!await party.ownedRole(db, userId, roleId)) fail(403, 'role_not_owned', 'Nhân vật không thuộc tài khoản đang đăng nhập.');
      const now = clock();
      const cutoff = now - party.PRESENCE_TTL;
      const self = await db.prepare('SELECT id, user_id, seen_at FROM game_players WHERE user_id = ? AND role_id = ? AND character_no BETWEEN 1 AND ?')
        .bind(userId, roleId, MAX_PLAYER_ROW).first();
      if (url.pathname === PLAYER) return json(await profile(db, party, self, url, cutoff));
      if (request.method === 'POST') {
        if (request.headers.get('Origin') !== url.origin) return json({ code: 'invalid_origin' }, 403);
        if (!self || self.seen_at <= cutoff) fail(409, 'presence_required', 'Hãy vào bản đồ để dùng chức năng kết bạn.');
        await change(db, self, await readBody(request), now);
      }
      return json(await list(db, self, cutoff));
    } catch (error) {
      if (error instanceof FriendError) return json({ code: error.code, error: error.message }, error.status);
      console.error('[Bạn bè]', error?.name ?? 'Error', error?.message ?? 'Không đọc được danh sách bạn bè');
      return json({ code: 'friends_unavailable', error: 'Chưa kết nối được danh sách bạn bè.' }, 503);
    }
  };
}
