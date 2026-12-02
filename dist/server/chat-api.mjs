import {readAnnouncements} from './admin-api.js';
import { savedCharacter, selectedItem } from './item-sharing.js';
import { isPlayerWireId, MAX_PLAYER_ROW, PLAYER_WIRE_BASE } from './game-party.js';

const PATH = '/api/game/chat';
const PRIVATE_CHANNEL = 5; // CHAT_TYPE_PRIVATE của APK 0004.
const CHANNELS = new Set([1, 2, 4, PRIVATE_CHANNEL]);
const BODY_LIMIT = 1_024;
const CHAT_LENGTH = 120; // Ô nhập chat của APK 0552.
const HISTORY_LIMIT = 20; // Bộ nhớ chat của APK 0085.
const RETENTION = 15 * 60_000;
const SEND_INTERVAL = 1_000;
const MAX_ID = 2_147_483_647;
const NONCE = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/;
const MARKUP = /[<>\x00-\x1f\x7f]|\/c|\/i|\/p/i;
const validUuid = value => typeof value === 'string' && NONCE.test(value);
const visibleName = value => value.replace(/[<>\x00-\x1f\x7f]|\/[cip]/ig, '').trim() || 'Người chơi';
const savedRole = alias => `EXISTS (SELECT 1 FROM game_saves saved, json_each(saved.save_json, '$.characters') role
  WHERE saved.user_id = ${alias}.user_id AND json_extract(role.value, '$.id') = ${alias}.role_id)`;

class ChatError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

function requireChat(condition, status, code) {
  if (!condition) throw new ChatError(status, code);
}

function json(value, status = 200, extra = {}) {
  return Response.json(value, { status, headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', ...extra } });
}

async function readMessage(request) {
  requireChat(request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase() === 'application/json', 415, 'invalid_content_type');
  requireChat(request.body, 400, 'invalid_chat');
  const reader = request.body.getReader();
  const bytes = new Uint8Array(BODY_LIMIT);
  let offset = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (offset + value.length > BODY_LIMIT) {
        void reader.cancel().catch(() => {});
        throw new ChatError(413, 'chat_too_large');
      }
      bytes.set(value, offset);
      offset += value.length;
    }
    const body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, offset)));
    requireChat(body && typeof body === 'object' && !Array.isArray(body) &&
      typeof body.text === 'string' && validUuid(body.nonce), 400, 'invalid_chat');
    requireChat(CHANNELS.has(body.channel), 400, 'chat_channel_unavailable');
    const { channel, targetId, targetWireId } = body;
    const privateLine = channel === PRIVATE_CHANNEL;
    requireChat(Object.keys(body).length === (privateLine ? 4 : 3), 400, 'invalid_chat');
    if (privateLine) {
      const validTarget = (validUuid(targetId) && targetWireId === undefined) ||
        (targetId === undefined && isPlayerWireId(targetWireId));
      requireChat(validTarget, 400, 'chat_invalid_recipient');
    }
    const text = body.text.normalize('NFC').trim();
    requireChat(text.length > 0 && text.length <= CHAT_LENGTH && !MARKUP.test(text), 400, 'invalid_chat');
    return { text, channel, nonce: body.nonce, targetId, targetWireId };
  } catch (error) {
    if (error instanceof ChatError) throw error;
    throw new ChatError(400, 'invalid_chat');
  } finally {
    reader.releaseLock();
  }
}

async function readChat(db, player, after, now, ttl, helpPrefix, helpTtl) {
  // Máy chủ tự xác định bản đồ và tổ đội của người nhận trong cùng truy vấn.
  const { results } = await db.prepare(`WITH recipient AS (
    SELECT p.id, p.map_id, p.shared_map, team.party_id, team.joined_at
    FROM game_players p LEFT JOIN game_party_members team ON team.player_id = p.id
    WHERE p.id = ?1 AND p.seen_at > ?2
  ), visible AS (
    SELECT m.* FROM recipient JOIN game_chat_messages m ON m.channel = 1 AND m.room = ''
    WHERE m.id > ?3 AND m.sent_at > ?4
    UNION ALL
    SELECT m.* FROM recipient r JOIN game_chat_messages m ON m.channel = 2 AND m.room = CAST(r.map_id AS TEXT)
    WHERE r.shared_map = 1 AND m.id > ?3 AND m.sent_at > ?4
    UNION ALL
    SELECT m.* FROM recipient r JOIN game_chat_messages m ON m.channel = 4 AND m.room = r.party_id
    WHERE m.id > ?3 AND m.sent_at > ?4 AND m.sent_at >= r.joined_at
  )
  SELECT m.id, m.channel, m.body AS text, m.items_json, m.sent_at AS sentAt, m.sender_id = ?1 AS self, p.character_no AS sender,
    p.name, p.job, p.sex, p.level, p.race, p.icon1, p.icon2, p.icon3
  FROM visible m JOIN game_players p ON p.id = m.sender_id
  WHERE NOT EXISTS(SELECT 1 FROM game_contact_settings c WHERE c.owner_id=?1 AND c.peer_id=m.sender_id AND c.blocked=1)
  ORDER BY m.id ${after === null ? 'DESC' : 'ASC'} LIMIT ?5`)
    .bind(player.id, now - ttl, after ?? 0, now - RETENTION, HISTORY_LIMIT).all();
  if (after === null) results.reverse();
  const messages = results.map(({ self, sentAt, ...message }) => {
    if (message.text.startsWith(helpPrefix)) {
      message.text = message.text.slice(message.text.indexOf('>') + 1);
      if (!self && sentAt > now - helpTtl) message.help = true;
    }
    const {items_json,...visible}=message;
    return { ...visible, self: !!self, ...(items_json ? {items:JSON.parse(items_json)} : {}) };
  });
  return { messages, after: messages.at(-1)?.id ?? after ?? 0 };
}

async function readPrivateChat(db, player, after, now, ttl) {
  // Chỉ truy vấn hộp đến và hộp đi của nhân vật đang xác thực.
  const { results } = await db.prepare(`WITH visible AS (
    SELECT * FROM game_private_chat_messages WHERE sender_id = ?1 AND id > ?2 AND sent_at > ?3
    UNION ALL
    SELECT * FROM game_private_chat_messages WHERE recipient_id = ?1 AND id > ?2 AND sent_at > ?3
  )
  SELECT m.id, 5 AS channel, m.body AS text, m.items_json, m.sender_id = ?1 AS self,
    author.character_no AS sender, author.name, author.job, author.sex, author.level, author.race,
    author.icon1, author.icon2, author.icon3, peer.character_no AS peer, peer.name AS peerName,
    peer.sex AS peerSex, peer.job AS peerJob, peer.level AS peerLevel, peer.race AS peerRace,
    peer.icon1 AS peerIcon1, peer.icon2 AS peerIcon2, peer.icon3 AS peerIcon3
  FROM visible m
    JOIN game_players viewer ON viewer.id = ?1 AND viewer.seen_at > ?4
    JOIN game_players author ON author.id = m.sender_id
    JOIN game_players peer ON peer.id = CASE WHEN m.sender_id = ?1 THEN m.recipient_id ELSE m.sender_id END
  WHERE NOT EXISTS(SELECT 1 FROM game_contact_settings c WHERE c.owner_id=?1 AND c.peer_id=m.sender_id AND c.blocked=1)
  ORDER BY m.id ${after === null ? 'DESC' : 'ASC'} LIMIT ?5`)
    .bind(player.id, after ?? 0, now - RETENTION, now - ttl, HISTORY_LIMIT).all();
  if (after === null) results.reverse();
  const privateMessages = results.map(message => ({
    ...message, items: message.items_json ? JSON.parse(message.items_json) : undefined, items_json:undefined, self: !!message.self, name: visibleName(message.name), peerName: visibleName(message.peerName),
  }));
  return { privateMessages, afterPrivate: privateMessages.at(-1)?.id ?? after ?? 0 };
}

const privateByNonce = (db, id, nonce) => db.prepare(`SELECT m.id, m.body, m.recipient_id AS targetId, peer.character_no AS targetRow
  FROM game_private_chat_messages m JOIN game_players peer ON peer.id = m.recipient_id
  WHERE m.sender_id = ? AND m.nonce = ?`).bind(id, nonce).first();
const publicByNonce = (db, id, nonce) => db.prepare('SELECT id, channel, body FROM game_chat_messages WHERE sender_id = ? AND nonce = ?')
  .bind(id, nonce).first();
const privateEligibility = (field) => `FROM game_players author, game_players peer
  WHERE author.id = ?1 AND ${field} = ?2 AND author.seen_at > ?3
    AND NOT EXISTS(SELECT 1 FROM game_contact_settings c WHERE c.owner_id=peer.id AND c.peer_id=author.id AND c.blocked=1)
    AND author.user_id <> peer.user_id AND author.character_no BETWEEN 1 AND ${MAX_PLAYER_ROW}
    AND peer.character_no BETWEEN 1 AND ${MAX_PLAYER_ROW} AND ${savedRole('author')} AND ${savedRole('peer')}
    AND (
      (author.shared_map = 1 AND peer.shared_map = 1 AND author.map_id = peer.map_id AND peer.seen_at > ?3)
      OR EXISTS (SELECT 1 FROM game_friend_links link WHERE link.player_low = min(author.id, peer.id)
        AND link.player_high = max(author.id, peer.id) AND link.accepted_at IS NOT NULL)
      OR EXISTS (SELECT 1 FROM game_private_chat_messages thread
        WHERE ((thread.sender_id = author.id AND thread.recipient_id = peer.id)
          OR (thread.sender_id = peer.id AND thread.recipient_id = author.id)) AND thread.sent_at > ?4)
    )`;

async function writePrivateChat(db, player, message, now, ttl) {
  const sameSend = row => row.body === message.text && (message.targetId === undefined
    ? row.targetRow + PLAYER_WIRE_BASE === message.targetWireId : row.targetId === message.targetId);
  const prior = await privateByNonce(db, player.id, message.nonce);
  if (prior) {
    requireChat(sameSend(prior), 409, 'chat_send_changed');
    return { id: prior.id };
  }
  requireChat(!await publicByNonce(db, player.id, message.nonce), 409, 'chat_send_changed');

  const eligibility = privateEligibility(message.targetId === undefined ? 'peer.character_no' : 'peer.id');
  const args = [player.id, message.targetId ?? message.targetWireId - PLAYER_WIRE_BASE, now - ttl, now - RETENTION];
  const insert = db.prepare(`INSERT INTO game_private_chat_messages (sender_id, recipient_id, nonce, body, sent_at, items_json)
    SELECT author.id, peer.id, ?5, ?6, ?7, ?9 ${eligibility}
    AND NOT EXISTS (SELECT 1 FROM game_chat_messages also WHERE also.sender_id = author.id AND also.nonce = ?5)
    AND NOT EXISTS (SELECT 1 FROM game_chat_messages previous JOIN game_players speaker ON speaker.id = previous.sender_id
      WHERE speaker.user_id = author.user_id AND previous.sent_at > ?8)
    AND NOT EXISTS (SELECT 1 FROM game_private_chat_messages previous JOIN game_players speaker ON speaker.id = previous.sender_id
      WHERE speaker.user_id = author.user_id AND previous.sent_at > ?8)
    ON CONFLICT(sender_id, nonce) DO NOTHING`)
    .bind(...args, message.nonce, message.text, now, now - SEND_INTERVAL, message.itemsJson ?? null);
  const prune = db.prepare(`DELETE FROM game_private_chat_messages
    WHERE id IN (SELECT id FROM game_private_chat_messages WHERE sent_at <= ? LIMIT 40)`).bind(now - RETENTION);
  await db.batch([insert, prune]);
  const row = await privateByNonce(db, player.id, message.nonce);
  if (row) {
    requireChat(sameSend(row), 409, 'chat_send_changed');
    return { id: row.id };
  }
  requireChat(!await publicByNonce(db, player.id, message.nonce), 409, 'chat_send_changed');
  const peer = await db.prepare(`SELECT 1 AS available ${eligibility}`).bind(...args).first();
  requireChat(peer, 409, 'chat_recipient_unavailable');
  throw new ChatError(429, 'chat_slow_down');
}

async function writeChat(db, player, message, now, ttl) {
  if (message.channel === PRIVATE_CHANNEL) return writePrivateChat(db, player, message, now, ttl);

  const prior = await publicByNonce(db, player.id, message.nonce);
  if (prior) {
    requireChat(prior.channel === message.channel && prior.body === message.text, 409, 'chat_send_changed');
    return { id: prior.id };
  }
  requireChat(!await privateByNonce(db, player.id, message.nonce), 409, 'chat_send_changed');
  if (message.channel === 2) requireChat(player.shared_map, 409, 'chat_map_unavailable');
  const insert = db.prepare(`INSERT INTO game_chat_messages (sender_id, nonce, channel, room, body, sent_at, items_json)
    SELECT p.id, ?1, ?2,
      CASE ?2 WHEN 2 THEN CAST(p.map_id AS TEXT) WHEN 4 THEN team.party_id ELSE '' END, ?3, ?4, ?8
    FROM game_players p LEFT JOIN game_party_members team ON team.player_id = p.id
    WHERE p.id = ?5 AND p.seen_at > ?6
      AND (?2 <> 2 OR p.shared_map = 1) AND (?2 <> 4 OR team.party_id IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM game_chat_messages previous
        JOIN game_players author ON author.id = previous.sender_id
        WHERE author.user_id = p.user_id AND previous.sent_at > ?7)
      AND NOT EXISTS (SELECT 1 FROM game_private_chat_messages also WHERE also.sender_id = p.id AND also.nonce = ?1)
      AND NOT EXISTS (SELECT 1 FROM game_private_chat_messages previous
        JOIN game_players author ON author.id = previous.sender_id
        WHERE author.user_id = p.user_id AND previous.sent_at > ?7)
    ON CONFLICT(sender_id, nonce) DO NOTHING`)
    .bind(message.nonce, message.channel, message.text, now, player.id, now - ttl, now - SEND_INTERVAL, message.itemsJson ?? null);
  const prune = db.prepare('DELETE FROM game_chat_messages WHERE id IN (SELECT id FROM game_chat_messages WHERE sent_at <= ? LIMIT 40)')
    .bind(now - RETENTION);
  await db.batch([insert, prune]);
  const row = await publicByNonce(db, player.id, message.nonce);
  if (row) {
    requireChat(row.channel === message.channel && row.body === message.text, 409, 'chat_send_changed');
    return { id: row.id };
  }
  requireChat(!await privateByNonce(db, player.id, message.nonce), 409, 'chat_send_changed');
  if (message.channel === 4) {
    const membership = await db.prepare('SELECT party_id FROM game_party_members WHERE player_id = ?').bind(player.id).first();
    requireChat(membership, 409, 'chat_party_required');
  }
  throw new ChatError(429, 'chat_slow_down');
}

export function createChatHandler(party, clock = Date.now) {
  return async function handleChat(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== PATH) return null;
    const method = request.method;
    if (method !== 'GET' && method !== 'POST') return json({ code: 'method_not_allowed' }, 405, { Allow: 'GET, POST' });
    const owner = request.headers.get('OAI-Authenticated-User-Id');
    const expected = request.headers.get('X-Game-Account');
    if (!owner || owner.length > 512) return json({ code: 'authentication_required' }, 401);
    if (expected !== owner) return json({ code: 'account_changed' }, 409);
    const rawRole = request.headers.get('X-Game-Role');
    const roleId = Number(rawRole);
    if (!/^\d{1,10}$/.test(rawRole ?? '') || roleId < 1 || roleId > MAX_ID) return json({ code: 'invalid_role' }, 400);
    const now = clock();
    try {
      const player = await party.activePlayer(env.DB, owner, roleId, now);
      requireChat(player && await party.ownedRole(env.DB, owner, roleId, true), 403, 'role_inactive');
      if (method === 'POST') {
        requireChat(request.headers.get('Origin') === url.origin, 403, 'invalid_origin');
        const message=await readMessage(request);
        const matches=[...message.text.matchAll(/\/b(\d{3})/g)];
        requireChat(!/\/b/i.test(message.text.replace(/\/b\d{3}/g,'')) && matches.length<=3,400,'invalid_chat');
        if (matches.length && !await publicByNonce(env.DB,player.id,message.nonce) && !await privateByNonce(env.DB,player.id,message.nonce)) {
          const record=await savedCharacter(env.DB,owner,roleId);
          try {
            const items=matches.map(match=>{
              const slot=Number(match[1]), found=record.role.inventory.find(item=>item.slot===slot);
              return structuredClone(selectedItem(record.role,{slot,id:found?.itemId,quantity:1}));
            });
            message.itemsJson=JSON.stringify(items);
          } catch {throw new ChatError(409,'chat_item_changed');}
        }
        return json(await writeChat(env.DB, player, message, now, party.PRESENCE_TTL),201);
      }
      const rawAfter = url.searchParams.get('after');
      const after = rawAfter === null ? null : Number(rawAfter);
      requireChat(after === null || /^\d{1,16}$/.test(rawAfter) && Number.isSafeInteger(after), 400, 'invalid_chat_cursor');
      const privateCursor = url.searchParams.get('afterPrivate');
      const afterPrivate = privateCursor === null || privateCursor === '' ? null : Number(privateCursor);
      requireChat(afterPrivate === null || /^\d{1,16}$/.test(privateCursor) && Number.isSafeInteger(afterPrivate),
        400, 'invalid_chat_cursor');
      const rawAnnouncement=url.searchParams.get('afterAnnouncement');
      const afterAnnouncement=rawAnnouncement===null||rawAnnouncement===''?null:Number(rawAnnouncement);
      requireChat(afterAnnouncement===null||/^\d{1,16}$/.test(rawAnnouncement)&&Number.isSafeInteger(afterAnnouncement),400,'invalid_chat_cursor');
      const rawRemoval=url.searchParams.get('afterAnnouncementRemoval');
      const afterRemoval=rawRemoval===null||rawRemoval===''?null:Number(rawRemoval);
      requireChat(afterRemoval===null||/^\d{1,16}$/.test(rawRemoval)&&Number.isSafeInteger(afterRemoval),400,'invalid_chat_cursor');
      const announcements=await readAnnouncements(env.DB,afterAnnouncement,now,afterRemoval);
      const visible = readChat(env.DB, player, after, now, party.PRESENCE_TTL, party.TEAM_HELP_PREFIX, party.TEAM_HELP_TTL);
      if (!url.searchParams.has('afterPrivate')) return json({...await visible,...announcements});
      const [publicChat, privateChat] = await Promise.all([visible, readPrivateChat(env.DB, player, afterPrivate, now, party.PRESENCE_TTL)]);
      return json({ ...publicChat, ...privateChat,...announcements });
    } catch (error) {
      if (error instanceof ChatError) return json({ code: error.code }, error.status);
      console.error('[Trò chuyện]', error?.name ?? 'Error', error?.message ?? 'Không đọc được kênh trò chuyện');
      return json({ code: 'chat_unavailable' }, 503);
    }
  };
}
