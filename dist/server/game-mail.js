import { compactMailbox, MAIL_STORAGE_POLICY } from './mail-cleanup.js';
import { normalizePetSkillLimits } from './pet-skill-policy.js';
import { cleanWeaponAdvancement } from './weapon-advancement.js';
import { savedCharacter, mailSelections, receiveItems, inventoryReceipt } from './item-sharing.js';
import { activeReward, retiredItem } from './retired-items.js';
import { forbiddenPetBook } from './pet-book-policy.js';
import { recalledPetFilter } from './pet-recall.js';
import { isPlayerWireId, MAX_PLAYER_ROW, PLAYER_WIRE_BASE, PRESENCE_TTL } from './game-party.js';

const PATH = '/api/game/mail';
const MAIL_LIMIT = MAIL_STORAGE_POLICY.limit;
const MAX_REQUEST_BYTES = 16384;
const MAX_TEXT_LENGTH = 100;
const REWARD = 8;
const DIRECT = 32;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const validId = value => Number.isSafeInteger(value) && value > 0;
const changed = result => result?.meta?.changes === 1;
const available = `FROM game_native_mail mail LEFT JOIN game_coop_rewards reward ON reward.id = mail.reward_id
  WHERE mail.user_id = ? AND mail.role_id = ? AND mail.deleted_at IS NULL
  AND (mail.reward_id IS NULL OR reward.claimed_at IS NULL)`;

function json(body, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
}

function plainText(value) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim() : '';
}

async function readBody(request) {
  if (request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json' || !request.body) return null;
  const reader = request.body.getReader();
  const bytes = new Uint8Array(MAX_REQUEST_BYTES);
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (length + value.length > bytes.length) {
        void reader.cancel().catch(() => {});
        return null;
      }
      bytes.set(value, length);
      length += value.length;
    }
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length)));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

function letter(row, includeBody) {
  const { reward, choice } = row.reward_id === null ? {} : activeReward(row);
  const choices = reward?.choices ?? [];
  const result = {
    id: row.id, type: row.kind, sender: row.sender_name, createdAt: row.created_at, readAt: row.read_at,
    title: row.kind === REWARD ? reward?.name || 'Thưởng vượt ải tổ đội' : `Thư của ${row.sender_name}`,
  };
  if (row.kind === REWARD && reward) {
    result.reward = {
      claimId: row.reward_id, stageId: row.stage_id, partyId: row.party_id, day: row.day,
      grantedAt: row.created_at, choice, choices,
      items: [...reward.items, ...choices.filter(([id]) => id === choice)],
      coins: reward.coins ?? 0, silver: reward.silver ?? 0, exp: reward.exp ?? 0,
      ...(row.grant_key ? { kind: 'dungeon', petExp: reward.petExp ?? 0, petUid: reward.petUid ?? null } : {}),
    };
  }
  if (row.attachments_json) {
    const attachments=JSON.parse(row.attachments_json).filter(item=>!retiredItem(item.itemId)&&!forbiddenPetBook(item));
    cleanWeaponAdvancement(attachments);
    for(const item of attachments)normalizePetSkillLimits(item.pet);
    if(row.attachments_claimed_at === null)result.attachments=attachments;
    if(includeBody)result.transfer=attachments;
  }
  if (includeBody) result.content = row.content;
  return result;
}

const dataFields = `mail.id, mail.kind, mail.sender_name, mail.content, mail.created_at, mail.read_at,
  mail.attachments_json, mail.attachments_claimed_at, mail.attachment_revision, mail.claim_revision, mail.reward_id, reward.stage_id, reward.party_id, reward.day, reward.choice, reward.reward_json, reward.grant_key`;

function specificLetter(db, userId, roleId, mailId) {
  return db.prepare(`SELECT ${dataFields} ${available} AND mail.id = ?`).bind(userId, roleId, mailId).first();
}

async function list(db, userId, roleId, url) {
  if (url.searchParams.get('stats') === '1') {
    const { results } = await db.prepare(`SELECT kind AS type, SUM(read_at IS NULL) AS unread,
      SUM(read_at IS NOT NULL) AS read ${available} GROUP BY kind`).bind(userId, roleId).all();
    return json({ counts: results });
  }
  if (!url.searchParams.has('type')) {
    const { results } = await db.prepare(`SELECT ${dataFields} ${available}
      ORDER BY mail.created_at DESC, mail.id DESC LIMIT ${MAIL_LIMIT}`).bind(userId, roleId).all();
    return json({ mail: results.map(row => letter(row, false)) });
  }
  const type = Number(url.searchParams.get('type'));
  const size = Number(url.searchParams.get('size'));
  const page = Number(url.searchParams.get('page'));
  if (![type, size, page].every(Number.isInteger) || type < 1 || type > 511 || size < 1 || size > 127 || page < 0 || page > 32767) {
    return json({ code: 'invalid_mail' }, 400);
  }
  const category = available + ' AND (mail.kind & ?) <> 0';
  const [count, { results }] = await Promise.all([
    db.prepare(`SELECT COUNT(*) AS total ${category}`).bind(userId, roleId, type).first(),
    db.prepare(`SELECT ${dataFields} ${category} ORDER BY mail.created_at DESC, mail.id DESC LIMIT ? OFFSET ?`)
      .bind(userId, roleId, type, size, size * page).all(),
  ]);
  return json({ total: count.total, mail: results.map(row => letter(row, false)) });
}

async function sendMail(db, userId, sender, data, now, env) {
  const { recipientId, recipientWireId, characterId } = data;
  const name = plainText(data.recipientName);
  const selection = [data.recipientName, recipientId, recipientWireId, characterId].filter(value => value !== undefined);
  const selector = isPlayerWireId(characterId) ? { field: 'player.character_no', value: characterId - PLAYER_WIRE_BASE }
    : name && name.length <= 32 ? { field: 'player.name', value: name, byName: true }
    : typeof recipientId === 'string' && UUID.test(recipientId) ? { field: 'player.id', value: recipientId }
    : isPlayerWireId(recipientWireId) ? { field: 'player.character_no', value: recipientWireId - PLAYER_WIRE_BASE } : null;
  const content = plainText(data.content);
  if (selection.length !== 1 || !selector || !content || content.length > MAX_TEXT_LENGTH || !UUID.test(data.sendKey ?? '')) {
    return json({ code: 'invalid_mail', error: 'Tên người nhận hoặc nội dung thư không hợp lệ.' }, 400);
  }
  const existing = await db.prepare('SELECT id, attachment_revision FROM game_native_mail WHERE sender_user_id = ? AND sender_role_id = ? AND send_key = ?')
    .bind(userId, sender.id, data.sendKey).first();
  if (existing) return json({ sent: true, revision: existing.attachment_revision });

  // Mở từ menu người chơi giữ đúng định danh ngay cả khi có tên trùng.
  let allowedTarget = '';
  const parameters = [selector.value];
  if (recipientWireId !== undefined) {
    // Mã số nhập tay xác nhận theo bản đồ hoặc bạn bè. UUID từ menu tiếp tục chỉ đúng người khi họ di chuyển.
    allowedTarget = `AND player.character_no BETWEEN 1 AND ${MAX_PLAYER_ROW}
      AND EXISTS (SELECT 1 FROM game_players author WHERE author.user_id = ? AND author.role_id = ?
        AND (author.user_id = player.user_id
          OR (author.seen_at > ? AND player.seen_at > ? AND author.shared_map = 1 AND player.shared_map = 1 AND author.map_id = player.map_id)
          OR EXISTS (SELECT 1 FROM game_friend_links link WHERE link.player_low = min(author.id, player.id)
            AND link.player_high = max(author.id, player.id) AND link.accepted_at IS NOT NULL)))`;
    parameters.push(userId, sender.id, now - PRESENCE_TTL, now - PRESENCE_TTL);
  }
  const { results: candidates } = await db.prepare(`SELECT player.id, player.user_id, player.role_id, player.character_no, player.name, player.level FROM game_players player
    JOIN game_saves saved ON saved.user_id = player.user_id WHERE ${selector.field} = ?
    AND EXISTS (SELECT 1 FROM json_each(saved.save_json, '$.characters') role
      WHERE json_extract(role.value, '$.id') = player.role_id
        ${selector.byName ? "AND json_extract(role.value, '$.name') = player.name" : ''})
    ${selector.byName ? 'AND player.character_no IS NOT NULL AND (player.user_id <> ? OR player.role_id <> ?)' : ''}
    ${allowedTarget} ORDER BY player.character_no LIMIT 21`).bind(...parameters, ...(selector.byName ? [userId, sender.id] : [])).all();
  if (!candidates.length) return json({ code: 'recipient_unavailable', error: 'Không tìm thấy người nhận thư.' }, 409);
  if (candidates.length > 1) return json({
    code: 'ambiguous_recipient',
    error: 'Có nhiều nhân vật trùng tên. Hãy chọn theo ID hoặc nhập ID vào ô người nhận.',
    candidates: candidates.slice(0, 20).map(row => ({
      characterId: PLAYER_WIRE_BASE + row.character_no, name: row.name, level: row.level,
    })),
  }, 409);
  const receiver = candidates[0];
  if (receiver.user_id === userId && receiver.role_id === sender.id) {
    return json({ code: 'invalid_recipient', error: 'Hãy chọn một nhân vật khác để gửi thư.' }, 400);
  }
  const blockFilter = `NOT EXISTS (SELECT 1 FROM game_contact_settings setting JOIN game_players author ON author.id=setting.peer_id
    WHERE setting.owner_id=? AND author.user_id=? AND author.role_id=? AND setting.blocked=1)`;
  if (data.attachments !== undefined) {
    try {
      await noBattle(db,userId,now);
      const record = await savedCharacter(db, userId, sender.id);
      const before = structuredClone(record.role.inventory);
      const attachments = await mailSelections(env, record.role, data.attachments);
      const insert = db.prepare(`INSERT OR IGNORE INTO game_native_mail
        (user_id, role_id, kind, sender_user_id, sender_role_id, sender_name, content, send_key, created_at, attachments_json, attachment_revision)
        SELECT ?, ?, ${DIRECT}, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE (SELECT COUNT(*) ${available}) < ${MAIL_LIMIT} AND ${blockFilter}
        AND EXISTS (SELECT 1 FROM game_saves WHERE user_id=? AND revision=?)
        AND NOT EXISTS (SELECT 1 FROM game_battle_members m JOIN game_battle_matches b ON b.id=m.match_id WHERE m.user_id=? AND b.status IN ('pending','active') AND b.expires_at>?)
        AND EXISTS (SELECT 1 FROM game_saves saved,json_each(saved.save_json,'$.characters') role WHERE saved.user_id=? AND json_extract(role.value,'$.id')=?)`)
        .bind(receiver.user_id, receiver.role_id, userId, sender.id, sender.name, content, data.sendKey, now,
          JSON.stringify(attachments), record.revision+1, receiver.user_id, receiver.role_id, receiver.id, userId, sender.id, userId, record.revision, userId, now, receiver.user_id, receiver.role_id);
      const update = db.prepare(`UPDATE game_saves SET save_json=?, revision=revision+1, updated_at=?
        WHERE user_id=? AND revision=? AND changes()=1`).bind(JSON.stringify(record.save),now,userId,record.revision);
      await db.batch([insert, update, inventoryReceipt(db,userId,record.revision+1,sender.id,before,record.role.inventory)]);
      const delivered = await db.prepare('SELECT attachment_revision FROM game_native_mail WHERE sender_user_id=? AND sender_role_id=? AND send_key=?')
        .bind(userId,sender.id,data.sendKey).first();
      if (!delivered) return json({code:'mail_conflict',error:'Thư chưa gửi: hộp thư đầy, người nhận chặn thư hoặc túi đồ vừa thay đổi.'},409);
      return json({sent:true, revision:delivered.attachment_revision});
    } catch (error) { return json({code:'invalid_attachment',error:error.message},409); }
  }
  const saved = await db.prepare(`INSERT OR IGNORE INTO game_native_mail
    (user_id, role_id, kind, sender_user_id, sender_role_id, sender_name, content, send_key, created_at)
    SELECT ?, ?, ${DIRECT}, ?, ?, ?, ?, ?, ?
    WHERE (SELECT COUNT(*) ${available}) < ${MAIL_LIMIT} AND ${blockFilter}`)
    .bind(receiver.user_id, receiver.role_id, userId, sender.id, sender.name, content, data.sendKey, now,
      receiver.user_id, receiver.role_id, receiver.id, userId, sender.id).run();
  if (!changed(saved) && !await db.prepare('SELECT 1 FROM game_native_mail WHERE sender_user_id = ? AND sender_role_id = ? AND send_key = ?')
    .bind(userId, sender.id, data.sendKey).first()) {
    if (!await db.prepare('SELECT 1 WHERE '+blockFilter).bind(receiver.id,userId,sender.id).first()) {
      return json({ code: 'recipient_unavailable', error: 'Không gửi được thư cho nhân vật này.' }, 409);
    }
    return json({ code: 'mailbox_full', error: 'Hộp thư người nhận đã đầy.' }, 409);
  }
  return json({ sent: true });
}

async function noBattle(db,owner,now) {
  const match=await db.prepare(`SELECT 1 FROM game_battle_members member JOIN game_battle_matches battle ON battle.id=member.match_id
    WHERE member.user_id=? AND battle.status IN ('pending','active') AND battle.expires_at>? LIMIT 1`).bind(owner,now).first();
  if(match)throw Error('Hãy kết thúc trận đấu trước khi gửi hoặc nhận vật phẩm.');
}

// Nhận thư và ghi túi trong cùng giao dịch, đủ ô mới nhận toàn bộ.
async function claimItems(db,userId,roleId,data,now) {
  if (!validId(data.id)) return json({code:'invalid_mail'},400);
  for (let attempt=0;attempt<3;attempt++) {
    const mail = await specificLetter(db,userId,roleId,data.id);
    if (!mail?.attachments_json) return json({code:'mail_unavailable',error:'Thư không có vật phẩm để nhận.'},404);
    if (mail.attachments_claimed_at !== null) return json({claimed:true,revision:mail.claim_revision,items:[]});
    try {
      await noBattle(db,userId,now);
      const record=await savedCharacter(db,userId,roleId), before=structuredClone(record.role.inventory);
      const attachments=JSON.parse(mail.attachments_json);
      const blocked=await recalledPetFilter(db,attachments);
      const added=receiveItems(record.role,attachments.filter(item=>!blocked(item)));
      const update=db.prepare(`UPDATE game_saves SET save_json=?,revision=revision+1,updated_at=?
        WHERE user_id=? AND revision=? AND EXISTS (SELECT 1 FROM game_native_mail
          WHERE id=? AND user_id=? AND role_id=? AND deleted_at IS NULL AND attachments_claimed_at IS NULL)
        AND NOT EXISTS (SELECT 1 FROM game_battle_members m JOIN game_battle_matches b ON b.id=m.match_id WHERE m.user_id=? AND b.status IN ('pending','active') AND b.expires_at>?)`)
        .bind(JSON.stringify(record.save),now,userId,record.revision,data.id,userId,roleId,userId,now);
      const mark=db.prepare('UPDATE game_native_mail SET attachments_claimed_at=?,claim_revision=? WHERE id=? AND attachments_claimed_at IS NULL AND changes()=1')
        .bind(now,record.revision+1,data.id);
      const result=await db.batch([update,mark,inventoryReceipt(db,userId,record.revision+1,roleId,before,record.role.inventory)]);
      if (changed(result[0])) return json({claimed:true,revision:record.revision+1,items:added});
    } catch(error) {return json({code:'attachment_unavailable',error:error.message},409);}
  }
  return json({code:'mail_conflict',error:'Túi đồ vừa thay đổi. Hãy nhận thư lại.'},409);
}

export function createMailHandler({ party }) {
  return async function handleMail(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== PATH) return null;
    if (request.method !== 'GET' && request.method !== 'POST') return json({ code: 'method_not_allowed' }, 405);
    const userId = request.headers.get('OAI-Authenticated-User-Id');
    if (!userId || userId.length > 512) return json({ code: 'authentication_required' }, 401);
    if (request.headers.get('X-Game-Account') !== userId) return json({ code: 'account_changed' }, 409);
    const raw = request.headers.get('X-Game-Role') ?? '';
    const roleId = Number(raw);
    if (!/^\d{1,10}$/.test(raw) || roleId < 1 || roleId > 2_147_483_647) return json({ code: 'invalid_role' }, 400);
    try {
      const db = env.DB;
      const role = await party.ownedRole(db, userId, roleId, true);
      if (!role) return json({ code: 'role_not_owned' }, 403);
      if (request.method === 'GET') {
        if(url.searchParams.get('stats')!=='1')await compactMailbox(db,userId,roleId,Date.now());
        return await list(db, userId, roleId, url);
      }
      if (request.headers.get('Origin') !== url.origin) return json({ code: 'invalid_origin' }, 403);
      const data = await readBody(request);
      const now = Date.now();
      if (data?.action === 'send') return await sendMail(db, userId, role, data, now, env);
      if (data?.action === 'claim-items') return await claimItems(db,userId,roleId,data,now);
      if (data?.action === 'read' || data?.action === 'attachment') {
        if (!validId(data.id)) return json({ code: 'invalid_mail' }, 400);
        const row = await specificLetter(db, userId, roleId, data.id);
        if (!row || (data.action === 'attachment' && row.kind !== REWARD && !row.attachments_json)) {
          return json({ code: 'mail_unavailable', error: 'Thư này đã được nhận hoặc không còn trong hộp thư.' }, 404);
        }
        await db.prepare(`UPDATE game_native_mail SET read_at = ? WHERE id = ? AND user_id = ? AND role_id = ?
          AND read_at IS NULL AND deleted_at IS NULL`).bind(now, data.id, userId, roleId).run();
        return json({ letter: letter({ ...row, read_at: row.read_at ?? now }, true) });
      }
      if (data?.action === 'delete' && Array.isArray(data.ids) && data.ids.length > 0 && data.ids.length <= MAIL_LIMIT && data.ids.every(validId)) {
        const ids = [...new Set(data.ids)];
        // Thư chưa nhận thưởng vẫn giữ lại để người chơi nhận đúng một lần.
        const results = [];
        for (let offset = 0; offset < ids.length; offset += 75) {
          const group = ids.slice(offset, offset + 75);
          const { results: deleted } = await db.prepare(`UPDATE game_native_mail SET deleted_at = ?
            WHERE user_id = ? AND role_id = ? AND kind = ${DIRECT} AND deleted_at IS NULL AND (attachments_json IS NULL OR attachments_claimed_at IS NOT NULL)
            AND id IN (${group.map(() => '?').join(',')}) RETURNING id`).bind(now, userId, roleId, ...group).all();
          results.push(...deleted.map(row => row.id));
        }
        return json({ deleted: results });
      }
      return json({ code: 'invalid_mail', error: 'Yêu cầu thư không hợp lệ.' }, 400);
    } catch (error) {
      console.error('[Thư]', error?.name ?? 'Error', error?.message ?? 'unknown');
      const overloaded=/overloaded|too many resources|SQLITE_BUSY|database is locked/i.test(error?.message??'');
      return json({ code: overloaded?'mail_server_busy':'mail_unavailable',
        error: overloaded?'Máy chủ thư đang quá tải truy vấn. Hãy thử lại sau ít giây.':'Chưa tải được dữ liệu thư. Hãy thử lại.',
        retryAfterMs:overloaded?10000:3000 }, 503);
    }
  };
}
