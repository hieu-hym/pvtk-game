import { validPetSkillLimits, normalizeSavePetSkills } from './pet-skill-policy.js';
import { roleItemCollections } from './pet-recall.js';
import {legionSaveGuard} from './legion-battle.js';
import { validLoadoutChanges } from './save-loadout.js';
import { followHeader, limitPartyMovement, partyWriteGuard } from './party-movement.js';
import { removeRetiredItems } from './retired-items.js';
import { removeRecalledPets } from './pet-recall.js';
import { readInventoryReceipts } from './game-battle-stock.js';
import { ordinaryCoopRewardConflict, settleCoopClaim } from './game-coop-rewards.js';

const SESSION_PATH = '/api/game/session';
const SAVE_PATH = '/api/game/save';
const AUTH_ID = 'oai-authenticated-user-id';
const EXPECTED_ACCOUNT = 'x-game-account';
const MAX_BODY_BYTES = 1024 * 1024;
const MAX_SAVE_DEPTH = 48;
const MAX_SAVE_VALUES = 150_000;
const MAX_COLLECTION_LENGTH = 16_384;
const MAX_STRING_LENGTH = 65_536;
const MAX_ACCOUNTS = 1;
const MAX_ACTIVE_CHARACTERS = 15 * MAX_ACCOUNTS;
const MAX_GAME_LEVEL = 100;
const PROTECTED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function json(value, status = 200, headers = {}) {
  return Response.json(value, {
    status,
    headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', ...headers }
  });
}

function error(status, code) {
  return json({ code }, status);
}

function accountId(request) {
  // The Sites gateway supplies a Site-scoped authenticated ID for signed-in visitors.
  const value = request.headers.get(AUTH_ID);
  return value && value.length <= 512 ? value : null;
}

const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
const isPositiveId = value => Number.isSafeInteger(value) && value > 0;
const isRevision = value => Number.isSafeInteger(value) && value >= 0 && value < Number.MAX_SAFE_INTEGER;
const claimIdPattern = /^(?:[a-f0-9]{32}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/;

function isBoundedJson(root) {
  const stack = [{ value: root, depth: 0 }];
  let seen = 1;
  while (stack.length) {
    const { value, depth } = stack.pop();
    if (depth > MAX_SAVE_DEPTH) return false;
    if (typeof value === 'string' && value.length > MAX_STRING_LENGTH) return false;
    if (typeof value === 'number' && !Number.isFinite(value)) return false;
    if (!value || typeof value !== 'object') continue;
    let length = 0;
    if (Array.isArray(value) && value.length > MAX_COLLECTION_LENGTH) return false;
    for (const key in value) {
      if (!Object.hasOwn(value, key)) continue;
      if (++length > MAX_COLLECTION_LENGTH || ++seen > MAX_SAVE_VALUES) return false;
      if (key.length > 512 || PROTECTED_KEYS.has(key)) return false;
      stack.push({ value: value[key], depth: depth + 1 });
    }
  }
  return true;
}

// Kiểm tra cấp pet cả lúc đang đeo, trong túi, kho hoặc quầy hàng.
function validPetLevels(character) {
  const collections = roleItemCollections(character);
  for (const items of collections) {
    if (!Array.isArray(items)) continue;
    for (const item of items) {
      const pet=item?.pet;
      if(!validPetSkillLimits(pet))return false;
      const level = pet?.level;
      if (level !== undefined && (!Number.isInteger(level) || level < 1 || level > MAX_GAME_LEVEL)) return false;
    }
  }
  return true;
}

const savedRoles = save => [...(save?.characters ?? []), ...(save?.deletedCharacters ?? [])]
  .filter(role => isPositiveId(role?.id));

// Thắng thua PK do giao dịch kết thúc trận ghi. Phiên cũ có thể gửi lại hồ sơ thiếu hai trường này.
function keepMatchResults(previous, incoming) {
  const old = new Map(savedRoles(previous).map(role => [role.id, role]));
  let changed = false;
  for (const role of savedRoles(incoming)) {
    const saved = old.get(role.id);
    for (const key of ['Pkwincount', 'Pklosecount']) {
      if (role[key] === saved?.[key]) continue;
      if (saved?.[key] === undefined) delete role[key];
      else role[key] = saved[key];
      changed = true;
    }
  }
  return changed;
}

// Tổng điểm gốc và điểm chưa cộng chỉ tăng theo số cấp nhân vật thực lên.
function validAttributeChanges(before, after) {
  const known = new Map(savedRoles(before).map(role => [role.id, role]));
  const seen = new Set();
  const points = role => role.baseStats.reduce((sum, n) => sum + n, role.attributePoints ?? 0);
  for (const role of savedRoles(after)) {
    if (seen.has(role.id)) return false;
    seen.add(role.id);
    const old = known.get(role.id);
    if (old && (role.level < old.level || role.accountId !== old.accountId || role.createdAt !== old.createdAt)) return false;
    // Cho phép giữ nguyên các chỉ số cũ khi chỉ sửa những phần khác của nhân vật.
    if (old && role.level === old.level && role.attributePoints === old.attributePoints &&
        JSON.stringify(role.baseStats) === JSON.stringify(old.baseStats)) continue;
    if (!Array.isArray(role.baseStats) || role.baseStats.length !== 5 ||
        !role.baseStats.every(n => Number.isSafeInteger(n) && n >= 0) ||
        !Number.isSafeInteger(role.attributePoints ?? 0) || (role.attributePoints ?? 0) < 0 ||
        !Number.isInteger(role.level) || role.level < 1 || role.level > MAX_GAME_LEVEL) return false;
    const newbie = (old ?? role).race === 0 && (old ?? role).job === 1;
    // official-v305: Hiệp Khách chủng 0 bắt đầu với 30+3 điểm; các nghề khác là 5×10.
    const start = newbie ? 33 : 50;
    let allowed = start + 3 * (role.level - 1);
    if (Array.isArray(old?.baseStats) && old.baseStats.length === 5 && old.baseStats.every(Number.isSafeInteger)) {
      // Bảo toàn điểm đã được máy chủ lưu ở các phiên bản trước.
      const inherited = points(old) + 3 * (role.level - old.level);
      allowed = old.progression === 'xia-v05' ? Math.max(inherited, 33 + 3 * (role.level - 1)) : inherited;
    }
    if (!Number.isSafeInteger(allowed) || points(role) > allowed) return false;
  }
  return true;
}

function validSave(save) {
  if (!isRecord(save) || save.schema !== 1 || !isPositiveId(save.nextAccount) || !isPositiveId(save.nextRole)) return false;
  if (!Array.isArray(save.accounts) || save.accounts.length > MAX_ACCOUNTS) return false;
  if (!Array.isArray(save.characters) || save.characters.length > MAX_ACTIVE_CHARACTERS) return false;
  if (save.deletedCharacters !== undefined && (!Array.isArray(save.deletedCharacters) || save.deletedCharacters.some(role=>!validPetLevels(role)))) return false;
  const accountCounts = new Map();
  for (const account of save.accounts) {
    if (!isRecord(account) || !isPositiveId(account.id) || account.id >= save.nextAccount || accountCounts.has(account.id)) return false;
    if (typeof account.name !== 'string' || !/^[\p{L}\p{N}_-]{1,32}$/u.test(account.name)) return false;
    if (!Number.isSafeInteger(account.lastRoleId) || account.lastRoleId < 0) return false;
    accountCounts.set(account.id, 0);
  }
  const characterIds = new Set();
  for (const character of save.characters) {
    if (!isRecord(character) || !isPositiveId(character.id) || character.id >= save.nextRole || characterIds.has(character.id)) return false;
    if (!accountCounts.has(character.accountId) || typeof character.name !== 'string' || !character.name.trim() || character.name.length > 16) return false;
    // These fields are read directly when opening a native character.
    if (!Number.isInteger(character.level) || character.level < 1 || character.level > MAX_GAME_LEVEL) return false;
    if (character.level2 != null && (!Number.isInteger(character.level2) || character.level2 < 0 || character.level2 > MAX_GAME_LEVEL)) return false;
    if (!validPetLevels(character)) return false;
    if (!Array.isArray(character.baseStats) || character.baseStats.length !== 5 || !character.baseStats.every(Number.isSafeInteger)) return false;
    if (!Array.isArray(character.inventory) || character.inventory.length > MAX_COLLECTION_LENGTH || !character.inventory.every(isRecord)) return false;
    const count = accountCounts.get(character.accountId) + 1;
    if (count > 15) return false;
    characterIds.add(character.id);
    accountCounts.set(character.accountId, count);
  }
  return isBoundedJson(save);
}

// Áp dụng quy tắc tên cho lần tạo và đổi tên. Dữ liệu tên cũ vẫn đọc được.
function validChangedNames(previous, incoming) {
  const old = new Map((previous?.characters ?? []).map(role => [role.id, role.name]));
  const key = name => name.trim().normalize('NFC').toLowerCase();
  return incoming.characters.every(role => {
    const name = role.name;
    if (old.get(role.id) === name) return true;
    return name === name.trim().normalize('NFC') && !/[\x00-\x1f\x7f<>/]/.test(name) &&
      !/^#?1[5-8]\d{8}$/.test(name) && !incoming.characters.some(other =>
        other.id !== role.id && other.accountId === role.accountId && key(other.name) === key(name));
  });
}

async function readSaveRequest(request) {
  const declaredLength = request.headers.get('Content-Length');
  if (declaredLength !== null && (!/^\d+$/.test(declaredLength) || Number(declaredLength) > MAX_BODY_BYTES)) {
    return { failure: error(413, 'save_too_large') };
  }
  if (!request.body) return { failure: error(400, 'invalid_save') };
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let used = 0, text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.byteLength > MAX_BODY_BYTES - used) {
        void reader.cancel().catch(() => {});
        return { failure: error(413, 'save_too_large') };
      }
      text += decoder.decode(value, { stream: true });
      used += value.byteLength;
    }
    const body = JSON.parse(text + decoder.decode());
    if (!isRecord(body) || !isRevision(body.revision)) return { failure: error(400, 'invalid_save') };
    if (body.position !== undefined) {
      const pos = body.position;
      const tile = value => Number.isInteger(value) && value >= 0 && value <= 255;
      if (body.revision === 0 || body.save !== undefined || body.coopClaim !== undefined || !isRecord(pos) ||
          !Number.isInteger(pos.index) || pos.index < 0 || pos.index >= MAX_ACTIVE_CHARACTERS ||
          !isPositiveId(pos.roleId) || !isPositiveId(pos.mapId) || !tile(pos.x) || !tile(pos.y)) {
        return { failure: error(400, 'invalid_position') };
      }
      return { revision: body.revision, position: pos };
    }
    if (!validSave(body.save)) return { failure: error(400, 'invalid_save') };
    removeRetiredItems(body.save);
    const claim = body.coopClaim;
    if (claim !== undefined && (!isRecord(claim) || !claimIdPattern.test(claim.claimId ?? '') ||
        !isRevision(claim.choice) || claim.choice > 2_147_483_647)) return { failure: error(400, 'invalid_coop_claim') };
    const owner = body.save.accountOwner;
    delete body.save.accountOwner;
    return { revision: body.revision, saveJson: JSON.stringify(body.save), claim, owner,
      hasCharacters: body.save.characters.length > 0 || !!body.save.deletedCharacters?.length };
  } catch {
    return { failure: error(400, 'invalid_save') };
  } finally {
    reader.releaseLock();
  }
}

async function loadSave(db, userId) {
  for (;;) {
    const row = await db.prepare('SELECT revision, save_json, updated_at FROM game_saves WHERE user_id = ?').bind(userId).first();
    if (!row) return { revision: 0, save: null, updatedAt: null };
    const save = JSON.parse(row.save_json);
    const petSkillsChanged = normalizeSavePetSkills(save);
    const retiredChanged = removeRetiredItems(save);
    const recalledChanged = await removeRecalledPets(db, save);
    if (!retiredChanged && !recalledChanged && !petSkillsChanged) return { revision: row.revision, save, updatedAt: row.updated_at };
    // Giữ các thay đổi vừa đến từ phiên khác trong khi chuyển bản lưu cũ.
    const updated = await db.prepare(`UPDATE game_saves SET revision = revision + 1, save_json = ?, updated_at = ?
      WHERE user_id = ? AND revision = ? RETURNING revision, updated_at`)
      .bind(JSON.stringify(save), Date.now(), userId, row.revision).first();
    if (updated) return { revision: updated.revision, save, updatedAt: updated.updated_at };
  }
}

async function writePosition(db, userId, revision, position, updatedAt, guard) {
  const role = '$.characters[' + position.index + ']';
  // Ghi vị trí đúng nhân vật trên bản đồ đã lưu, cùng giao dịch tăng phiên bản.
  return db.prepare(`UPDATE game_saves SET revision = revision + 1, updated_at = ?,
      save_json = json_set(save_json, ?, CAST(? AS INTEGER), ?, CAST(? AS INTEGER))
    WHERE user_id = ? AND revision = ? AND json_extract(save_json, ?) = ?
      AND json_extract(save_json, ?) = ? AND ${partyWriteGuard} RETURNING revision, updated_at`)
    .bind(updatedAt, role + '.x', position.x, role + '.y', position.y, userId, revision,
      role + '.id', position.roleId, role + '.mapId', position.mapId, userId, guard).first();
}

async function writeSave(db, userId, revision, {saveJson, position, guard, corrections}) {
  const updatedAt = Date.now();
  // Trả hàng đã ghi trực tiếp. D1 có thể tính cả cập nhật do trigger vị trí kích hoạt.
  const saved = position ? await writePosition(db, userId, revision, position, updatedAt, guard) : revision === 0
    ? await db.prepare(`INSERT INTO game_saves (user_id, revision, save_json, updated_at) VALUES (?, 1, ?, ?)
        ON CONFLICT(user_id) DO NOTHING RETURNING revision, updated_at`).bind(userId, saveJson, updatedAt).first()
    : await db.prepare(`UPDATE game_saves SET revision = revision + 1, save_json = ?, updated_at = ?
        WHERE user_id = ? AND revision = ? AND ${partyWriteGuard} AND ${legionSaveGuard} RETURNING revision, updated_at`).bind(saveJson, updatedAt, userId, revision, userId, guard,userId,updatedAt,saveJson).first();
  if (saved) return json({ revision: saved.revision, updatedAt: saved.updated_at, ...(corrections.length && {partyPositions:corrections}) });
  const current = await db.prepare('SELECT revision FROM game_saves WHERE user_id = ?').bind(userId).first();
  return json({ code: 'revision_conflict', revision: current?.revision ?? 0 }, 409);
}

async function saveWithParty(db, userId, revision, saveJson, position, scope, claim) {
  // Đi một mình hoặc dẫn đội: vị trí vẫn chỉ cần một lệnh ghi có kiểm tra thành viên.
  if (!scope && !claim) {
    const direct = await writeSave(db, userId, revision, {saveJson,position,guard:'',corrections:[]});
    if (direct.ok || (await direct.clone().json()).revision !== revision) return direct;
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    const now = Date.now();
    const checked = await limitPartyMovement(db, userId, saveJson, position, scope, now);
    let response;
    if (claim) {
      const result = await settleCoopClaim(db, userId, revision, checked.saveJson, claim, now, checked.guard);
      if (!result) return error(409, 'coop_claim_unavailable');
      const body = result.status === 200 && checked.corrections.length
        ? {...result.body,partyPositions:checked.corrections} : result.body;
      response = json(body, result.status);
    } else response = await writeSave(db, userId, revision, checked);
    if (response.status !== 409 || await db.prepare(`SELECT ${partyWriteGuard} AS same`).bind(userId,checked.guard).first('same')) return response;
    // Đổi trưởng đội, vào hoặc rời đội giữa hai lần đọc phải kiểm tra lại quyền ngay lúc ghi.
  }
  return error(503, 'party_changed');
}

export async function handleGameApi(request, env) {
  const url = new URL(request.url);
  if (url.pathname !== SESSION_PATH && url.pathname !== SAVE_PATH) return null;
  const userId = accountId(request);
  if (url.pathname === SESSION_PATH) {
    if (request.method !== 'GET') return json({ code: 'method_not_allowed' }, 405, { Allow: 'GET' });
    return json(userId ? { authenticated: true, userId } : { authenticated: false });
  }
  if (request.method !== 'GET' && request.method !== 'PUT') return json({ code: 'method_not_allowed' }, 405, { Allow: 'GET, PUT' });
  if (!userId) return error(401, 'authentication_required');
  const expectedAccount = request.headers.get(EXPECTED_ACCOUNT);
  // Ghi tiến độ chỉ trong phiên đã mở đúng tài khoản.
  if ((request.method === 'PUT' || expectedAccount !== null) && expectedAccount !== userId) {
    return error(409, 'account_changed');
  }
  try {
    if (request.method === 'GET') {
      const after = url.searchParams.get('after');
      const save = await loadSave(env.DB, userId);
      // Phiên cũ so sánh nguyên văn bản lưu khi mất xác nhận trong lúc nâng cấp.
      if (save.save && request.headers.get('X-Game-Store') === 'account') save.save.accountOwner = userId;
      if (after === null) return json(save);
      if (!/^\d{1,16}$/.test(after) || !isRevision(Number(after))) return error(400, 'invalid_revision');
      const [inventoryChanges,followers]=await Promise.all([
        readInventoryReceipts(env.DB,userId,Number(after),save.revision),
        env.DB.prepare(`SELECT p.role_id AS id FROM game_players p
          JOIN game_party_members m ON m.player_id=p.id JOIN game_parties t ON t.id=m.party_id
          WHERE p.user_id=? AND p.id<>t.leader_id`).bind(userId).all(),
      ]);
      return json({ ...save, inventoryChanges, partyRoleIds:followers.results.map(row=>row.id) });
    }
    if (request.headers.get('Origin') !== url.origin) return error(403, 'invalid_origin');
    const mediaType = request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase();
    if (mediaType !== 'application/json') return error(415, 'invalid_content_type');
    let { failure, revision, saveJson, claim, position, owner, hasCharacters } = await readSaveRequest(request);
    if (failure) return failure;
    const scope = followHeader(request.headers.get('X-Game-Follow'));
    if (position) return await saveWithParty(env.DB, userId, revision, null, position, scope);
    // Phiên mới có thể gộp tạo tài khoản và nhân vật vào cùng lần ghi đầu tiên.
    if ((owner !== undefined && owner !== userId) || (owner === undefined && revision === 0 && hasCharacters)) {
      return error(403, 'save_owner_mismatch');
    }
    // Phiên đã mở trước lần nâng cấp vẫn ghi được đúng nhân vật máy chủ đang giữ.
    const incoming = JSON.parse(saveJson);
    if (await removeRecalledPets(env.DB, incoming)) saveJson = JSON.stringify(incoming);
    const current = revision > 0 ? await loadSave(env.DB, userId) : { revision: 0, save: null };
    if (current.revision !== revision) {
      // Cho phép xác nhận lại giao dịch nhận thưởng đã ghi thành công trước đó.
      if (claim && current.revision === revision + 1) {
        return await saveWithParty(env.DB, userId, revision, saveJson, null, scope, claim);
      }
      return json({ code: 'revision_conflict', revision: current.revision }, 409);
    }
    if (!validChangedNames(current.save, incoming)) return error(400, 'invalid_character_name');
    if (!validAttributeChanges(current.save, incoming) || !validLoadoutChanges(current.save, incoming)) {
      return error(400, 'invalid_character_progress');
    }
    if (owner === undefined && hasCharacters) {
      // Một số bản cũ có ô lưu trữ trống trong danh sách nhân vật đã xóa.
      const knownRoles = save => [...(save?.characters ?? []), ...(save?.deletedCharacters ?? []).filter(role => isPositiveId(role?.id))];
      const identities = new Map(knownRoles(current.save).map(role => [role.id,role]));
      const oldSlots = save => (save?.deletedCharacters ?? []).filter(role => !isPositiveId(role?.id)).map(role => JSON.stringify(role));
      const savedSlots = new Set(oldSlots(current.save));
      if (oldSlots(incoming).some(slot => !savedSlots.has(slot)) || knownRoles(incoming).some(role => {
        const previous = identities.get(role.id);
        return !previous || previous.createdAt !== role.createdAt || previous.name !== role.name;
      })) {
        return error(403, 'save_owner_mismatch');
      }
    }
    const confirmedSave = keepMatchResults(current.save, incoming) ? JSON.stringify(incoming) : saveJson;
    if (confirmedSave.includes('"partyQuestBattle"')) {
      // Trận phát sinh khi trả nhiệm vụ chỉ được ghi bởi giao dịch tổ đội.
      const mismatch = await env.DB.prepare(`SELECT 1 AS invalid FROM json_each(?, '$.characters') incoming
        WHERE json_extract(incoming.value, '$.partyQuestBattle') IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM game_saves saved JOIN json_each(saved.save_json, '$.characters') prior
          WHERE saved.user_id = ? AND saved.revision = ?
            AND json_extract(prior.value, '$.id') = json_extract(incoming.value, '$.id')
            AND json_extract(prior.value, '$.partyQuestBattle') = json_extract(incoming.value, '$.partyQuestBattle')) LIMIT 1`)
        .bind(confirmedSave, userId, revision).first();
      if (mismatch) {
        const current = await loadSave(env.DB, userId);
        if (current.revision !== revision) return json({ code: 'revision_conflict', revision: current.revision }, 409);
        return error(409, 'party_quest_battle_changed');
      }
    }
    if (!claim && await ordinaryCoopRewardConflict(env.DB, userId, revision, confirmedSave, Date.now())) {
      return error(409, 'coop_reward_in_mail');
    }
    return await saveWithParty(env.DB, userId, revision, confirmedSave, null, scope, claim);
  } catch {
    return error(503, 'save_unavailable');
  }
}
