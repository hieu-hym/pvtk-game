import { dungeonEntryGuard } from './dungeon-entry-guard.js';
import {selectedLegion,legionFence,recoverLegion} from './legion-battle.js';
import { prepareCoopEquipmentRewards } from "./equipment-loot.js";
import { battleStockStatements, prepareBattleStock, preparePkResult, stockRevisionGuards } from './game-battle-stock.js';
import { coopRewardStatement, dungeonRewardStatements, readCoopClaim, selectCoopReward } from './game-coop-rewards.js';

const PATH = '/api/game/battle';
const CONSENT_MS = 60_000;
const ENTRY_MS = 60_000;
const KEEP_RESULT_MS = 5 * 60_000;
const MAX_ROUND_RETRIES = 8;
const MAX_COMMAND_BYTES = 4096;
const PAGE_ROUNDS = 4;
const ID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const CLAIM_ID = /^(?:[a-f0-9]{32}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/;
const MAX_ID = 2_147_483_647;
const MAX_TEAM_PLAYERS = 5;
const CHALLENGE_FORMATION = 'monster-v1';
// APK 0061 và 0228: chủ tướng ở ô 25, thú ở ô 24, đồng đội xếp quanh vị trí giữa.
const CHALLENGE_RIGHT_SLOTS = [25, 23, 27, 21, 29];
const NATIVE_PET_SLOT = 1; // Ô xuất chiến trong APK 0033.
const NATIVE_DUNGEON_VICTORY = 2; // Người chơi ở phía phải như trận quái gốc.
const COLUMNS = 'm.id, m.status, m.revision, m.state_json, m.expires_at';
const rows = n => Array(n).fill('?').join(', ');
const validId = n => Number.isInteger(n) && n > 0 && n <= MAX_ID;
const updated = result => result?.meta?.changes === 1;

class BattleError extends Error {
  constructor(code, status) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

function check(value, code, status = 409) {
  if (!value) throw new BattleError(code, status);
}

function json(payload, status = 200, headers = {}) {
  return Response.json(payload, {
    status,
    headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', ...headers },
  });
}

async function readCommand(request) {
  const contentType = request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase();
  check(contentType === 'application/json', 'invalid_content_type', 415);
  check(request.body, 'invalid_action', 400);
  const reader = request.body.getReader();
  const bytes = new Uint8Array(MAX_COMMAND_BYTES);
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (size + value.byteLength > bytes.length) {
        void reader.cancel().catch(() => {});
        throw new BattleError('request_too_large', 413);
      }
      bytes.set(value, size);
      size += value.byteLength;
    }
    const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size)));
    check(data && typeof data === 'object' && !Array.isArray(data), 'invalid_action', 400);
    return data;
  } catch (error) {
    if (error instanceof BattleError) throw error;
    throw new BattleError('invalid_action', 400);
  } finally {
    reader.releaseLock();
  }
}

function validateCommand(data) {
  const actions = {
    challenge: ['targetId'], coop: ['stageId', 'groupId', 'nodeId'], dungeon: ['groupId'],
    'coop-board': ['stageId'], 'coop-exit': ['stageId', 'nodeId'],
    'coop-claim': ['stageId'],
    'coop-select': ['claimId', 'choice'],
    accept: ['matchId'], reject: ['matchId'], cancel: ['matchId'], ready: ['matchId'],
    plan: ['matchId', 'opcode', 'bodyBase64'],
  };
  const name = data.action;
  check(typeof name === 'string' && Object.hasOwn(actions, name), 'invalid_action', 400);
  const fields = name === 'challenge' && Object.hasOwn(data, 'mode') ? [...actions[name], 'mode'] : actions[name];
  check(Object.keys(data).length === fields.length + 1 && fields.every(key => Object.hasOwn(data, key)), 'invalid_action', 400);
  for (const field of fields) {
    const value = data[field];
    const valid = field === 'bodyBase64' ? typeof value === 'string' && value.length <= 2048
      : field === 'opcode' ? value === 12533
      : field === 'mode' ? ['legion', 'solo', 'team'].includes(value)
      : field === 'claimId' ? typeof value === 'string' && CLAIM_ID.test(value)
      : field === 'targetId' || field === 'matchId' ? typeof value === 'string' && ID.test(value)
      : field === 'nodeId' ? validId(value) || value === 0
      : validId(value);
    check(valid, 'invalid_action', 400);
  }
  return data;
}

async function getMember(db, userId, roleId) {
  return db.prepare(`SELECT id, user_id, role_id, name, map_id, shared_map, seen_at
    FROM game_players WHERE user_id = ? AND role_id = ?`).bind(userId, roleId).first();
}

async function getPeer(db, playerId) {
  return db.prepare(`SELECT id, user_id, role_id, name, map_id, shared_map, seen_at
    FROM game_players WHERE id = ?`).bind(playerId).first();
}

async function legionTeam(db,player){
 const record=await db.prepare('SELECT save_json FROM game_saves WHERE user_id=?').bind(player.user_id).first();
 const save=record&&JSON.parse(record.save_json),role=save?.characters.find(r=>r.id===player.role_id);
 check(role,'role_not_owned',403);const ids=selectedLegion(save,role).map(r=>r.id);
 return {partyId:player.id,leaderId:player.id,legionRoleIds:ids,legionState:JSON.stringify(role.legion??null),players:[{...player,legionRoleIds:ids}]};
}
function findParty(db, player) {
  return db.prepare(`SELECT p.id, p.leader_id FROM game_party_members member
    JOIN game_parties p ON p.id = member.party_id WHERE member.player_id = ?`).bind(player.id).first();
}
async function getParty(db, player) {
  const group = await findParty(db, player);
  // Tiến độ giữ theo đội trưởng, cùng bảng lưu bền vững hiện có của quân đoàn.
  return { id: group?.leader_id ?? player.id, leader_id: group?.leader_id ?? player.id };
}
async function onlineTeam(db, player, group) {
  check(group.leader_id === player.id, 'leader_required', 403);
  const { results } = await db.prepare(`SELECT p.id, p.user_id, p.role_id, p.name, p.map_id, p.shared_map, p.seen_at
    FROM game_party_members member JOIN game_players p ON p.id = member.player_id
    WHERE member.party_id = ? ORDER BY p.id <> ?, member.joined_at, p.id`).bind(group.id, player.id).all();
  check(results.length >= 1 && results.length <= MAX_TEAM_PLAYERS && results[0].id === player.id, 'invalid_team_size');
  return { partyId: player.id, onlinePartyId: group.id, leaderId: player.id, players: results };
}
async function getTeam(db, player) {
  const group = await findParty(db, player);
  return group ? onlineTeam(db, player, group) : legionTeam(db, player);
}
async function pkLineup(db,player,target,requestedMode){
 check(player.user_id!==target.user_id,'invalid_opponent',400);
 const [own, other] = await Promise.all([findParty(db, player), findParty(db, target)]);
 if (own || other || requestedMode === 'team') {
   check(requestedMode !== 'legion' && requestedMode !== 'solo', 'party_changed');
   check(!own || !other || own.id !== other.id, 'invalid_opponent', 400);
   const opponent = other && other.leader_id !== target.id ? await getPeer(db, other.leader_id) : target;
   check(opponent, 'player_busy_or_changed');
   const side = p => ({partyId:p.id,leaderId:p.id,players:[p]});
   return {pkMode:'team',teams:await Promise.all([
     own ? onlineTeam(db,player,own) : side(player),
     other ? onlineTeam(db,opponent,other) : side(opponent),
   ])};
 }
 if (requestedMode === 'solo') return {pkMode:'solo',teams:[player,target].map(p=>({partyId:p.id,leaderId:p.id,players:[p]}))};
 return {pkMode:'legion',teams:await Promise.all([legionTeam(db,player),legionTeam(db,target)])};
}

function assertAvailable(teams, mapId, now, ttl) {
  const players = teams.flatMap(team => team.players);
  check(new Set(players.map(player => player.user_id)).size === players.length, 'duplicate_account');
  check(players.every(player => player.shared_map && player.map_id === mapId), 'not_same_map');
  check(players.every(player => player.seen_at > now - ttl), 'player_inactive');
  return players;
}

function memberFence(value, now, ttl) {
  const players = value.teams.flatMap(team => team.players);
  let sql = ` AND (SELECT COUNT(*) FROM game_players WHERE map_id = ? AND shared_map = 1
    AND seen_at > ? AND id IN (${rows(players.length)})) = ?`;
  const values = [value.mapId, now - ttl, ...players.map(player => player.id), players.length];
  for(const team of value.teams){
    if(team.legionRoleIds){
      const fence=legionFence(team);sql+=fence.sql;values.push(...fence.values);
      sql+=' AND NOT EXISTS (SELECT 1 FROM game_party_members WHERE player_id = ?)';values.push(team.leaderId);
    }
    else if (team.onlinePartyId) {
      sql += ` AND EXISTS (SELECT 1 FROM game_parties WHERE id = ? AND leader_id = ?)
        AND (SELECT count(*) FROM game_party_members WHERE party_id = ?) = ?
        AND (SELECT count(*) FROM game_party_members WHERE party_id = ? AND player_id IN (${rows(team.players.length)})) = ?`;
      values.push(team.onlinePartyId,team.leaderId,team.onlinePartyId,team.players.length,
        team.onlinePartyId,...team.players.map(p=>p.id),team.players.length);
    } else {
      sql += ' AND NOT EXISTS (SELECT 1 FROM game_party_members WHERE player_id = ?)';
      values.push(team.leaderId);
    }
  }
  return { sql, values };
}

function rosterStillAvailable(db, fence) {
  return db.prepare('SELECT 1 AS available WHERE 1 = 1' + fence.sql).bind(...fence.values).first();
}

function lineupSignature(teams) {
  return JSON.stringify(teams.map(t => [t.leaderId,t.onlinePartyId ?? null,t.legionState ?? null,
    t.legionRoleIds ?? null,t.players.map(p=>p.id).sort()]).sort((a,b)=>a[0].localeCompare(b[0])));
}

function requiredConsent(value) {
  return value.mode === 'pk' ? value.teams.map(team => team.leaderId) : value.teams[0].players.map(player => player.id);
}

function publicMatch(row, value, self) {
  const [left, right] = value.teams;
  return {
    id: row.id, mode: value.mode, status: row.status, round: value.round, deadline: value.deadline,
    ...(value.mode === 'pk' ? { pkMode: value.pkMode ?? 'team' } : {}),
    selfActorId: self, challengerId: left.leaderId, opponentId: right?.leaderId ?? null,
    challengerName: left.players.find(player => player.id === left.leaderId).name,
    opponentName: right?.players.find(player => player.id === right.leaderId).name ?? null,
    partyId: left.partyId, stageId: value.stage?.stageId ?? null,
    groupId: value.stage?.groupId ?? value.dungeon?.groupId ?? null, nodeId: value.stage?.nodeId ?? null,
    ...(value.dungeon ? { mapId: value.mapId, ...(value.dungeon.leaderTarget ? {leaderTarget:value.dungeon.leaderTarget} : {}) } : {}),
    ...(value.dungeon && row.status === 'finished' && value.result === NATIVE_DUNGEON_VICTORY && value.dungeon.nextGroupId
      ? { nextGroupId: value.dungeon.nextGroupId } : {}),
    result: value.result ?? null, reason: value.reason ?? null,
    canRespond: row.status === 'pending' && requiredConsent(value).includes(self) && !value.confirmations.includes(self),
    canCancel: row.status === 'pending' && self === left.leaderId,
    confirmations: [...value.confirmations],
    submitted: value.plans.some(entry => entry.playerId === self),
    entryPending: !!value.entry,
    entryReady: value.entry?.ready.includes(self) ?? false,
  };
}

function activeFence() {
  return `NOT EXISTS (SELECT 1 FROM game_battle_members bm JOIN game_battle_matches m ON m.id = bm.match_id
    WHERE bm.player_id = ? AND m.status IN ('pending', 'active') AND ${entryExpiry('m')} > ?)`;
}

// Hết hạn vào trận thì giải phóng đội ngay cả khi hai thiết bị đã ngắt kết nối.
function entryExpiry(table) {
  return `min(${table}.expires_at, coalesce(CASE WHEN json_type(${table}.state_json, '$.entry') = 'object'
    THEN json_extract(${table}.state_json, '$.deadline') END, ${table}.expires_at))`;
}

function withRoleGuard(guard, records, players, value) {
  if (!records) return guard;
  const revisions = value.dungeon ? dungeonEntryGuard(records,players,value) : stockRevisionGuards(records.map(({ revision }, index) => ({ userId: players[index].user_id, revision })));
  return { sql: guard.sql + revisions.sql, values: [...guard.values, ...revisions.values] };
}

function continuationFence(guard, value, now) {
  const previousMatchId = value.dungeon?.previousMatchId;
  if (!previousMatchId) return guard;
  return {
    sql: guard.sql + ` AND EXISTS (SELECT 1 FROM game_battle_matches parent
      WHERE parent.id = ? AND parent.status = 'finished' AND parent.expires_at > ?
      AND json_extract(parent.state_json, '$.result') = ?
      AND json_extract(parent.state_json, '$.dungeon.nextGroupId') = ?)
      AND NOT EXISTS (SELECT 1 FROM game_battle_matches child WHERE child.status IN ('active', 'finished')
      AND (child.status = 'finished' OR child.expires_at > ?)
      AND json_extract(child.state_json, '$.dungeon.previousMatchId') = ?)`,
    values: [...guard.values, previousMatchId, now, NATIVE_DUNGEON_VICTORY, value.dungeon.groupId, now, previousMatchId],
  };
}

async function createMatch(db, value, players, now, ttl, records, activeUntil) {
  const id = crypto.randomUUID();
  const status = activeUntil ? 'active' : 'pending';
  const expiresAt = activeUntil || now + CONSENT_MS;
  const guard = continuationFence(withRoleGuard(memberFence(value, now, ttl), records, players,value), value, now);
  const insert = db.prepare(`INSERT INTO game_battle_matches (id, status, revision, state_json, expires_at, updated_at)
    SELECT ?, ?, 1, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM game_battle_members b
      JOIN game_battle_matches m ON m.id = b.match_id WHERE b.user_id IN (${rows(players.length)})
      AND m.status IN ('pending','active') AND ${entryExpiry('m')} > ?)${guard.sql}`)
    .bind(id, status, JSON.stringify(value), expiresAt, now, ...players.map(player => player.user_id), now, ...guard.values);
  const membership = players.map(player => db.prepare(`INSERT INTO game_battle_members (match_id, player_id, user_id)
    SELECT id, ?, ? FROM game_battle_matches WHERE id = ?`).bind(player.id, player.user_id, id));
  const prune = db.prepare(`DELETE FROM game_battle_matches WHERE id IN (SELECT id FROM game_battle_matches
    WHERE expires_at < ? ORDER BY expires_at LIMIT 12)`).bind(now - KEEP_RESULT_MS);
  const results = await db.batch([insert, ...membership, prune]);
  check(updated(results[0]), 'player_busy_or_changed');
  return { id, status, revision: 1, expires_at: expiresAt };
}

function getMatch(db, player, now, id) {
  const query = `SELECT ${COLUMNS} FROM game_battle_members b JOIN game_battle_matches m ON m.id = b.match_id
    WHERE b.player_id = ? AND b.user_id = ?`;
  if (id) return db.prepare(`${query} AND m.id = ? AND m.expires_at > ?`)
    .bind(player.id, player.user_id, id, now - KEEP_RESULT_MS).first();
  // Chỉ sắp xếp mã trận; lấy JSON lớn sau LIMIT để giảm tài nguyên D1.
  return db.prepare(`WITH candidate AS MATERIALIZED (SELECT m.id
    FROM game_battle_members b JOIN game_battle_matches m ON m.id=b.match_id
    WHERE b.player_id=? AND b.user_id=? AND m.expires_at>?
    ORDER BY CASE WHEN m.status IN ('active','pending') THEN 0 ELSE 1 END,m.updated_at DESC,m.id DESC LIMIT 1)
    SELECT ${COLUMNS} FROM candidate c JOIN game_battle_matches m ON m.id=c.id`)
    .bind(player.id,player.user_id,now).first();
}

function matchUpdate(db, row, value, status, now, expiresAt, guard = { sql: '', values: [] }) {
  return db.prepare(`UPDATE game_battle_matches SET revision = revision + 1, state_json = ?,
    status = ?, updated_at = ?, expires_at = ? WHERE id = ? AND revision = ?${guard.sql}`)
    .bind(JSON.stringify(value), status, now, expiresAt, row.id, row.revision, ...guard.values);
}

async function updateMatch(db, row, value, status, now, expiresAt = row.expires_at, guard) {
  const result = await matchUpdate(db, row, value, status, now, expiresAt, guard).run();
  return updated(result) ? { id: row.id, status, revision: row.revision + 1, expires_at: expiresAt } : null;
}

function coopRecord(db, partyId, stageId) {
  return db.prepare('SELECT revision, progress_json FROM game_legion_runs WHERE party_id = ? AND stage_id = ?')
    .bind(partyId, stageId).first();
}

function ownedActors(value, playerId) {
  return value.fight.actors.filter(actor => actor.controllerId === playerId);
}

function playerFrame(actor, player, roleId, reservedId) {
  const owner = actor.controllerId === player;
  const isRole = actor.modelType === 3;
  const helper=owner&&actor.roleId!==undefined&&actor.roleId!==roleId;
  const localPet = owner && actor.modelType === 4 && !helper;
  // Bộ đọc gốc chỉ đọc mã trợ chiến khi ID đầu gói trùng ID người điều khiển.
  return { ...actor, id: (owner && isRole) || localPet ? roleId : reservedId,
    ...(helper&&isRole?{modelType:10,localLegionId:actor.roleId}:{}),
    statusBits: actor.statusBits ?? actor.battleStatus, localPet,
    keepoutAttackTime: actor.keepoutAttackTime ?? actor.keepoutAtkTime };
}

function mirrorPosition(position) {
  if (position >= 0 && position < 10) return 20 + (position ^ 1);
  if (position >= 20 && position < 30) return (position - 20) ^ 1;
  return position;
}

function challengeSlots(side, index) {
  const hero = CHALLENGE_RIGHT_SLOTS[index];
  const pet = hero - 1;
  if (side === 1) return { position: hero, petPosition: pet };
  return { position: mirrorPosition(hero), petPosition: mirrorPosition(pet) };
}

function usesMirroredView(value, playerId) {
  return value.challengeFormation === CHALLENGE_FORMATION && value.teams[0].players.some(actor => actor.id === playerId);
}

function mirrorActors(actors) {
  return actors.map(actor => ({ ...actor, position: mirrorPosition(actor.position) }));
}

function mirrorCommand(command) {
  const mirrored = { ...command, position: mirrorPosition(command.position) };
  if (command.targetPosition !== undefined) {
    mirrored.targetPosition = mirrorPosition(command.targetPosition);
    mirrored.raw = [command.raw[0], mirrored.targetPosition & 255, ...command.raw.slice(2)];
  }
  return mirrored;
}

function renderPlayers(actors, player) {
  const reserved = new Set(actors.filter(actor => actor.modelType !== 3).map(actor => actor.id));
  reserved.add(player.role_id);
  let remoteId = MAX_ID;
  return actors.map(actor => {
    while (reserved.has(remoteId)) remoteId--;
    return playerFrame(actor, player.id, player.role_id, remoteId--);
  });
}

async function respond(db, row, value, player, after, now, wire, includeFrames) {
  if (!row) return json({ match: null, frames: [], serverTime: now });
  const match = publicMatch(row, value, player.id);
  const frames = [];
  if (includeFrames && value.fight) {
    const remainingMs = Math.max(0, (value.deadline ?? now) - now);
    const mirror = usesMirroredView(value, player.id);
    if (!after && row.status === 'active') {
      const actors = renderPlayers(value.fight.actors, player);
      const packet = wire.encodeBattleStart({
        battleId: value.nativeId, type: value.battleType, result: value.result,
        round: value.round, remainingMs, waitStatus: 0, nextGroupId: 0,
        actors: mirror ? mirrorActors(actors) : actors,
      });
      frames.push({ seq: value.frameSeq, ...packet });
    } else if (after > 0 && after < value.frameSeq) {
      const { results } = await db.prepare(`SELECT sequence, payload_json FROM game_battle_rounds
        WHERE match_id = ? AND sequence > ? AND sequence <= ? ORDER BY sequence LIMIT ?`)
        .bind(row.id, after, value.frameSeq, PAGE_ROUNDS).all();
      for (const entry of results) {
        const update = JSON.parse(entry.payload_json);
        if (mirror) {
          const { left, right } = wire.NATIVE_BATTLE.result;
          if (update.result === left) update.result = right;
          else if (update.result === right) update.result = left;
          update.actors = mirrorActors(update.actors);
          update.controls = update.controls.map(control => wire.remapBattleControlPositions(control, mirrorPosition));
        }
        const packet = wire.encodeBattleUpdate({ ...update, remainingMs, waitStatus: 0 });
        frames.push({ seq: entry.sequence, ...packet, ...(update.vitalLimits?.length
          ? { vitalLimits: mirror ? mirrorActors(update.vitalLimits) : update.vitalLimits } : {}) });
      }
    }
  }
  const inventoryRevision = value.inventoryRevisions?.[player.id];
  const ownLegion=value.fight?.actors.filter(actor=>actor.controllerId===player.id&&actor.roleId!==player.role_id).map(actor=>({position:usesMirroredView(value,player.id)?mirrorPosition(actor.position):actor.position,roleId:actor.roleId,kind:actor.modelType}));
  return json({ match, frames, serverTime: now, ...(ownLegion?.length?{legionActors:ownLegion}:{}),
    ...(inventoryRevision ? { inventoryRevision } : {}) });
}

export function createBattleHandler({ party, wire, engine, coop, dungeon, clock = Date.now }) {
  const ttl = party.PRESENCE_TTL;

  async function boardRequest(db, player, data, env, now) {
    check(player.seen_at > now - ttl, 'presence_required');
    const team = await getParty(db, player);
    const game = await coop.loadCoopStage(data.stageId, env);
    check(game, 'invalid_stage', 404);
    if (game.mapId !== undefined) check(game.mapId === player.map_id, 'not_same_map');
    let row = await coopRecord(db, team.id, data.stageId);
    let progress = row ? JSON.parse(row.progress_json) : null;
    if ((!progress || progress.day !== coop.coopDay(now)) && data.action === 'coop-board') {
      check(team.leader_id === player.id, 'leader_required');
      const lineup = await getTeam(db, player);
      const available = assertAvailable([lineup], player.map_id, now, ttl);
      const roles = await roleList(db, available);
      coop.assertCoopRoster(game, roles, player.map_id);
      const board = await coop.createCoopProgress(data.stageId, env, now);
      board.roster = available.map(member => member.id).sort();
      const fence = memberFence({ teams: [lineup], mapId: player.map_id }, now, ttl);
      if (!row) {
        await db.prepare(`INSERT OR IGNORE INTO game_legion_runs (party_id, stage_id, revision, progress_json)
          SELECT id, ?, 1, ? FROM game_players WHERE id = ? AND id = ? AND ${activeFence()}${fence.sql}`)
          .bind(data.stageId, JSON.stringify(board), team.id, player.id, player.id, now, ...fence.values).run();
      } else {
        await db.prepare(`UPDATE game_legion_runs SET revision = revision + 1, progress_json = ?
          WHERE party_id = ? AND stage_id = ? AND revision = ?
          AND EXISTS (SELECT 1 FROM game_players WHERE id = ? AND id = ?) AND ${activeFence()}${fence.sql}`)
          .bind(JSON.stringify(board), team.id, data.stageId, row.revision, team.id, player.id, player.id, now, ...fence.values).run();
      }
      row = await coopRecord(db, team.id, data.stageId);
      progress = row ? JSON.parse(row.progress_json) : null;
    }
    check(progress && progress.day === coop.coopDay(now), 'stage_not_started');
    if (data.action === 'coop-board' && atStageStart(progress)) return json({ progress, serverTime: now });
    check(progress.roster.includes(player.id), 'stage_roster_changed');
    if (data.action === 'coop-board') return json({ progress, serverTime: now });
    check(team.leader_id === player.id, 'leader_required');
    const lineup = await getTeam(db, player);
    const members = assertAvailable([lineup], player.map_id, now, ttl);
    check(sameStageRoster(progress, members), 'stage_roster_changed');
    coop.assertCoopRoster(game, await roleList(db, members), player.map_id);
    const next = await coop.coopExit(data.stageId, data.nodeId, progress, env, now);
    check(next, 'invalid_stage_move');
    const fence = memberFence({ teams: [lineup], mapId: player.map_id }, now, ttl);
    const update = db.prepare(`UPDATE game_legion_runs SET revision = revision + 1, progress_json = ?
      WHERE party_id = ? AND stage_id = ? AND revision = ?
      AND EXISTS (SELECT 1 FROM game_players WHERE id = ? AND id = ?) AND ${activeFence()}${fence.sql}`)
      .bind(JSON.stringify(next), team.id, data.stageId, row.revision, team.id, player.id, player.id, now, ...fence.values);
    const result = next.finished
      ? (await db.batch([update, coopRewardStatement(db, { stage: game, progress: next, partyId: team.id, members, now })]))[0]
      : await update.run();
    check(updated(result), 'party_busy_or_changed');
    return json({ progress: next, serverTime: now });
  }

  function sameStageRoster(progress, players) {
    return progress.roster.length === players.length && players.every(player => progress.roster.includes(player.id));
  }

  function atStageStart(progress) {
    return progress.position === 0 && progress.round === 0 && !progress.finished;
  }

  async function loadStage(db, value, roles, env, now) {
    const stage = value.stage;
    const lineup = value.teams[0];
    const row = await coopRecord(db, lineup.partyId, stage.stageId);
    check(row, 'stage_not_started');
    if (stage.revision !== undefined) check(stage.revision === row.revision, 'stage_changed');
    const progress = JSON.parse(row.progress_json);
    const rosterChanged = !sameStageRoster(progress, lineup.players);
    check(!rosterChanged || (stage.revision === undefined && atStageStart(progress)), 'stage_roster_changed');
    const scenario = await coop.startStage({ ...stage, roles, mapId: value.mapId, progress, env, now });
    check(scenario, 'invalid_stage_move');
    if (!rosterChanged) return { scenario, revision: row.revision };

    // Cho đồng đội mới tham gia ở ô xuất phát, giữ nguyên tiến độ và điều kiện nhận thưởng.
    progress.roster = lineup.players.map(member => member.id).sort();
    const fence = memberFence(value, now, ttl);
    const result = await db.prepare(`UPDATE game_legion_runs SET revision = revision + 1, progress_json = ?
      WHERE party_id = ? AND stage_id = ? AND revision = ? AND ${activeFence()}${fence.sql}`)
      .bind(JSON.stringify(progress), lineup.partyId, stage.stageId, row.revision, lineup.leaderId, now, ...fence.values).run();
    check(updated(result), 'party_busy_or_changed');
    return { scenario, revision: row.revision + 1 };
  }

  async function battleRecords(db, players) {
    const records = await Promise.all(players.map(player => party.roleRecord(db, player.user_id, player.role_id)));
    check(records.every(Boolean), 'role_not_owned', 403);
    return records;
  }

  async function roleList(db, players, records) {
    const saved = records ?? await battleRecords(db, players);
    return saved.map(({role, save}, index) => ({
      ...role,
      battleLegionRoles: players[index].legionRoleIds ? selectedLegion(save, role).slice(1) : [],
    }));
  }

  async function previousDungeon(db, value, players, now) {
    const { groupId } = value.dungeon;
    const leader = value.teams[0];
    const previous = await db.prepare(`SELECT parent.id, json_extract(parent.state_json, '$.dungeon.scenarioData') AS source
      FROM game_battle_members member
      JOIN game_battle_matches parent ON parent.id = member.match_id
      WHERE member.player_id = ? AND parent.status = 'finished' AND parent.expires_at > ?
      AND json_extract(parent.state_json, '$.result') = ? AND json_extract(parent.state_json, '$.mode') = 'dungeon'
      AND json_extract(parent.state_json, '$.teams[0].partyId') = ?
      AND json_extract(parent.state_json, '$.mapId') = ?
      AND json_extract(parent.state_json, '$.dungeon.nextGroupId') = ?
      AND (SELECT COUNT(*) FROM game_battle_members WHERE match_id = parent.id) = ?
      AND (SELECT COUNT(*) FROM game_battle_members WHERE match_id = parent.id AND player_id IN (${rows(players.length)})) = ?
      AND NOT EXISTS (SELECT 1 FROM game_battle_matches child WHERE child.status IN ('active', 'finished')
        AND (child.status = 'finished' OR child.expires_at > ?)
        AND json_extract(child.state_json, '$.dungeon.previousMatchId') = parent.id)
      ORDER BY parent.updated_at DESC, parent.id DESC LIMIT 1`)
      .bind(leader.leaderId, now, NATIVE_DUNGEON_VICTORY, leader.partyId, value.mapId, groupId,
        players.length, ...players.map(member => member.id), players.length, now).first();
    return previous ? { id: previous.id, scenarioData: JSON.parse(previous.source) } : null;
  }

  async function dungeonScenario(db, value, roles, players, env, now) {
    check(dungeon?.loadDungeonEncounter, 'battle_source_unavailable', 503);
    const location = value.dungeon;
    check(roles.every(role => role.mapId === value.mapId), 'not_same_map');
    check(roles.every(role => role.hp > 0), 'dungeon_health');
    const previous = await previousDungeon(db, value, players, now);
    const leaderIndex=players.findIndex(player=>player.id===value.teams[0].leaderId);
    check(leaderIndex>=0,'leader_required',403);
    const leaderRole=roles[leaderIndex];
    const scenario = await dungeon.loadDungeonEncounter(env, { db, groupId: location.groupId, mapId: value.mapId,
      partyId: value.teams[0].onlinePartyId ?? value.teams[0].partyId, roles, leaderRole, now,
      previous: previous?.scenarioData });
    return { ...scenario, previousMatchId: previous?.id,
      leaderTarget:{leaderId:value.teams[0].leaderId,roleId:leaderRole.id,mapId:value.mapId,
        x:leaderRole.x,y:leaderRole.y,groupId:location.groupId,npcId:scenario.scenarioData.npcId} };
  }

  async function requestMatch(db, player, data, env, now, synchronizedEntry, expectedLineup = null) {
    const mode = data.action === 'challenge' ? 'pk' : data.action;
    let lineup;
    if (mode === 'pk') {
      const target = await getPeer(db, data.targetId);
      check(target && target.id !== player.id, 'invalid_opponent', 400);
      lineup = await pkLineup(db, player, target, data.mode);
    } else lineup = { teams: [await getTeam(db, player)] };
    check(!expectedLineup || lineupSignature(lineup.teams)===expectedLineup,'player_busy_or_changed');
    const players = assertAvailable(lineup.teams, player.map_id, now, ttl);
    if (mode === 'pk') {
      // Gửi lại cùng lời mời dùng đúng mã cũ; hai bên mời chéo dùng chung một trận.
      const prior = await getMatch(db, player, now, null);
      if (prior?.status === 'pending') {
        const offered = JSON.parse(prior.state_json);
        if (offered.mode === 'pk' && offered.pkMode === lineup.pkMode && offered.mapId === player.map_id &&
            lineupSignature(offered.teams) === lineupSignature(lineup.teams) &&
            await rosterStillAvailable(db, memberFence(offered,now,ttl))) {
          const row = offered.teams[0].leaderId === player.id ? prior
            : await acceptMatch(db,prior,offered,player,env,now);
          check(row, 'match_changed');
          return {row,value:offered};
        }
        // Chỉ người gửi mới được thay lời mời còn chờ của chính mình.
        if (offered.teams[0].leaderId === player.id || !await rosterStillAvailable(db,memberFence(offered,now,ttl))) {
          offered.reason = 'invitation_replaced';
          check(await updateMatch(db,prior,offered,'cancelled',now,now+KEEP_RESULT_MS),'match_changed');
        }
      }
    }
    if(mode==='dungeon'){
      const prior=await getMatch(db,player,now,null);
      if(prior?.status==='active'){
        const offered=JSON.parse(prior.state_json);
        if(!offered.entry || offered.deadline>now){
          check(offered.mode==='dungeon' && offered.mapId===player.map_id && offered.dungeon.groupId===data.groupId &&
          lineupSignature(offered.teams)===lineupSignature(lineup.teams) &&
          await rosterStillAvailable(db,memberFence(offered,now,ttl)),'player_busy_or_changed');
          return {row:prior,value:offered};
        }
      }
    }
    const records = mode === 'dungeon' ? await battleRecords(db, players) : null;
    const roles = mode === 'pk' ? null : await roleList(db, players, records);
    const value = {
      mode, ...lineup, mapId: player.map_id, battleType: mode === 'pk' ? 4 : 2,
      stage: mode === 'coop' ? { stageId: data.stageId, groupId: data.groupId, nodeId: data.nodeId } : null,
      ...(mode === 'dungeon' ? { dungeon: { groupId: data.groupId } } : {}),
      confirmations: [player.id], plans: [], frameSeq: 0, round: 0, deadline: null, result: 0,
      ...(synchronizedEntry ? { synchronizedEntry: true } : {}),
    };
    if (value.stage) value.stage.revision = (await loadStage(db, value, roles, env, now)).revision;
    if (value.dungeon) {
      const scenario = await dungeonScenario(db, value, roles, players, env, now);
      if (scenario.previousMatchId) value.dungeon.previousMatchId = scenario.previousMatchId;
      // Vào trận cùng đội trưởng sau khi máy chủ kiểm tra cả đội và mục tiêu.
      try {
        const active = await prepareActivation(value, players, roles, scenario, env, now, players.map(member => member.id));
        return { row: await createMatch(db, active.value, players, now, ttl, records, active.expiresAt), value: active.value };
      } catch(error) {
        if(error?.code==='player_busy_or_changed')error.entryLineup=lineupSignature(lineup.teams);
        throw error;
      }
    }
    if(value.stage){const scenario=(await loadStage(db,value,roles,env,now)).scenario;const active=await prepareActivation(value,players,roles,scenario,env,now,[player.id]);return {row:await createMatch(db,active.value,players,now,ttl,null,active.expiresAt),value:active.value};}
    try {
      return { row: await createMatch(db, value, players, now, ttl), value };
    } catch (error) {
      if (mode !== 'pk' || error?.code !== 'player_busy_or_changed') throw error;
      // Hai yêu cầu có thể cùng đọc trước giao dịch INSERT đầu tiên.
      const prior = await getMatch(db,player,now,null);
      const offered = prior && JSON.parse(prior.state_json);
      if (!offered || !['pending','active'].includes(prior.status) || offered.mode !== 'pk' ||
          offered.pkMode !== lineup.pkMode || offered.mapId !== player.map_id ||
          lineupSignature(offered.teams) !== lineupSignature(lineup.teams)) throw error;
      if (prior.status === 'pending' && !await rosterStillAvailable(db,memberFence(offered,now,ttl))) throw error;
      const row = prior.status === 'active' || offered.teams[0].leaderId === player.id ? prior
        : await acceptMatch(db,prior,offered,player,env,now);
      check(row,'match_changed');
      return {row,value:offered};
    }
  }

  async function acceptMatch(db, row, value, player, env, now) {
    const participants = requiredConsent(value);
    check(participants.includes(player.id), 'consent_required', 403);
    if (value.confirmations.includes(player.id)) return row;
    check(row.status === 'pending' && row.expires_at > now, 'match_changed');
    const evidence = { ...value, confirmations: [...value.confirmations, player.id] };
    const guard = memberFence(value, now, ttl);
    // Hủy lời mời khi đội hình đổi để các thành viên có thể mời lại ngay.
    const cancelChangedRoster = async () => {
      const offered = { ...value, reason: value.mode === 'pk' ? 'pk_roster_changed' : 'coop_roster_changed' };
      const cancelled = await updateMatch(db, row, offered, 'cancelled', now, now + KEEP_RESULT_MS);
      if (cancelled) value.reason = offered.reason;
      return cancelled;
    };
    if (!await rosterStillAvailable(db, guard)) return cancelChangedRoster();
    if (evidence.confirmations.length < participants.length) {
      const pending = await updateMatch(db, row, evidence, 'pending', now, row.expires_at, guard);
      if (pending) value.confirmations = evidence.confirmations;
      if (!pending && !await rosterStillAvailable(db, guard)) return cancelChangedRoster();
      return pending;
    }
    const members = value.teams.flatMap(team => team.players);
    const roles = await roleList(db, members);
    let scenario = null;
    if (value.stage) {
      try {
        scenario = (await loadStage(db, value, roles, env, now)).scenario;
      } catch (error) {
        if (['stage_changed', 'stage_not_started', 'stage_roster_changed', 'coop_stage_stale'].includes(error?.code)) {
          return cancelChangedRoster();
        }
        throw error;
      }
    }
    const next = await prepareActivation(value, members, roles, scenario, env, now, evidence.confirmations);
    const active = await updateMatch(db, row, next.value, 'active', now, next.expiresAt, guard);
    if (active) Object.assign(value, next.value);
    if (!active && !await rosterStillAvailable(db, guard)) return cancelChangedRoster();
    return active;
  }

  async function prepareActivation(value, members, roles, scenario, env, now, confirmations) {
    // Hai bên dùng cùng một đội hình và một trạng thái ngẫu nhiên trên máy chủ.
    const seed = crypto.getRandomValues(new Uint32Array(1))[0] || 1;
    const owners=value.teams.flatMap((team,side)=>{
      if (!team.legionRoleIds) return team.players.map((member,index)=>{
        const role=roles[members.findIndex(p=>p.id===member.id)];
        const slots=value.dungeon?challengeSlots(1,index):value.mode==='pk'?challengeSlots(side,index):{
          position:scenario?.heroSlots?.[index]??index*2,petPosition:scenario?(scenario.petSlots?.[index]??null):index*2+1};
        return {id:1500000000+side*5+index,kind:'role',role,roleId:role.id,
          controllerId:member.id,team:side,index,...slots};
      });
      const main=roles[members.findIndex(player=>player.id===team.leaderId)];
      const army=[main,...(main.battleLegionRoles??[])];
      check(JSON.stringify(army.map(r=>r.id))===JSON.stringify(team.legionRoleIds),'player_busy_or_changed');
      return army.map((role,index)=>{
        const slots=value.dungeon?challengeSlots(1,index):value.mode==='pk'?challengeSlots(side,index):{
          position:scenario?.heroSlots?.[index]??index*2,petPosition:scenario?(scenario.petSlots?.[index]??null):index*2+1};
        return {id:1500000000+side*5+index,kind:'role',role,roleId:role.id,controllerId:team.leaderId,
          legion:index>0,team:side,index,...slots};
      });
    });
    const fight = await engine.prepareBattle({ actors: owners, scenario, mode: value.mode, seed, env, now });
    check(fight?.actors?.length && fight.state && fight.firstRoundMs > 0 && fight.roundMs > 0 && fight.maxRounds > 0,
      'battle_source_unavailable', 503);
    let dungeonState = value.dungeon;
    if (dungeonState) {
      const pets = new Set(fight.actors.filter(actor => actor.modelType === 4).map(actor => actor.controllerId));
      const petUids = Object.fromEntries(members.flatMap((member, index) => {
        if (!pets.has(member.id)) return [];
        const pet = roles[index].inventory?.find(item => item.slot === NATIVE_PET_SLOT && item.pet)?.pet;
        return pet?.uid ? [[member.id, pet.uid]] : [];
      }));
      dungeonState = { ...dungeonState, leaderTarget:scenario.leaderTarget, scenarioData: scenario.scenarioData, nextGroupId: scenario.nextGroupId,
        petUids, lootSeed: crypto.randomUUID() };
    }
    const next = {
      ...value, confirmations, fight: { state: fight.state, actors: fight.actors },
      ...(value.stage ? {equipmentLoot:{boss:scenario.monsters.some(monster=>monster.monstertype>=2),mapId:value.mapId,monsterIds:scenario.monsters.map(m=>m.id).filter(Number.isInteger),seed:crypto.randomUUID()}} : {}),
      ...(value.mode === 'pk' ? { challengeFormation: CHALLENGE_FORMATION } : {}),
      ...(dungeonState ? { dungeon: dungeonState } : {}),
      battleType: scenario?.battleType ?? value.battleType, nativeId: seed % MAX_ID || 1,
      frameSeq: 1, roundMs: fight.roundMs, deadline: now + (value.synchronizedEntry ? ENTRY_MS : fight.firstRoundMs),
      ...(value.synchronizedEntry ? { entry: { ready: [], firstRoundMs: fight.firstRoundMs, maxRounds: fight.maxRounds } } : {}),
    };
    return { value: next, expiresAt: next.deadline + (fight.maxRounds + 2) * next.roundMs };
  }

  function allReady(value) {
    return value.teams.flatMap(team => team.players).every(player =>
      !ownedActors(value, player.id).some(actor => actor.hp > 0 && !actor.retired) ||
      value.plans.some(plan => plan.playerId === player.id));
  }

  async function settle(db, row, value, env, now) {
    let plans = value.plans.flatMap(entry => entry.plans);
    const participants = value.teams.flatMap(team => team.players);
    let play, writes;
    for (;;) {
      play = await engine.resolveRound({ state: value.fight.state, plans, mode: value.mode, now, env });
      const stock = await prepareBattleStock(db, participants, play?.consumed ?? [], engine.consumableIdentity);
      if (!stock.skippedPositions.size) {
        writes = stock.writes;
        break;
      }
      const available = plans.filter(plan => plan.kind !== 'item' || !stock.skippedPositions.has(plan.position));
      check(available.length < plans.length, 'battle_source_unavailable', 503);
      plans = available;
    }
    check(play?.state && play.actors && Number.isInteger(play.round) && play.round > value.round &&
      Number.isInteger(play.result) && Array.isArray(play.controls), 'battle_source_unavailable', 503);
    const complete = play.result !== 0;
    if (value.mode === 'pk' && [wire.NATIVE_BATTLE.result.left,wire.NATIVE_BATTLE.result.right].includes(play.result)) {
      const winningSide = play.result === wire.NATIVE_BATTLE.result.left ? 'left' : 'right';
      writes = await preparePkResult(db, participants, play.actors, winningSide, writes);
    }
    let rewards;
    if (complete && value.dungeon) {
      ({ writes, rewards } = await dungeon.prepareDungeonSettlement(db, participants, { matchId: row.id,
        groupId: value.dungeon.groupId, scenarioData: value.dungeon.scenarioData, actors: play.actors,
        petUids: value.dungeon.petUids, lootSeed: value.dungeon.lootSeed,
        now, win: play.result === wire.NATIVE_BATTLE.result.right, env }, writes));
    }
    if (complete && value.stage && play.result === wire.NATIVE_BATTLE.result.left) {
      rewards = await prepareCoopEquipmentRewards(env,participants,{matchId:row.id,groupId:value.stage.groupId,
        boss:value.equipmentLoot?.boss ?? false,mapId:value.equipmentLoot?.mapId??value.mapId,monsterIds:value.equipmentLoot?.monsterIds??[],seed:value.equipmentLoot?.seed ?? row.id});
    }
    if(complete&&value.mode!=='pk')writes=await recoverLegion(db,participants,play.actors,writes);
    // Gói cập nhật gốc chỉ mang máu hiện tại. Gửi kèm giới hạn khi hiệu ứng làm đổi nó.
    const priorActors = new Map(value.fight.actors.map(actor => [actor.position, actor]));
    const vitalLimits = play.actors.filter(actor => {
      const prior = priorActors.get(actor.position);
      return prior && (actor.maxHp !== prior.maxHp || actor.maxMp !== prior.maxMp);
    }).map(({ position, maxHp, maxMp }) => ({ position, maxHp, maxMp }));
    value.previousPlans = value.plans.map(plan => ({ playerId: plan.playerId, body: plan.body }));
    value.fight = { state: play.state, actors: play.actors };
    value.result = play.result;
    value.round = play.round;
    value.frameSeq++;
    value.plans = [];
    value.deadline = complete ? null : now + value.roundMs;
    const settlement = crypto.randomUUID();
    value.settlementId = settlement;
    if (writes.length) {
      value.inventoryRevisions ??= {};
      for (const write of writes) value.inventoryRevisions[write.playerId] = write.revision + 1;
    }
    const status = complete ? 'finished' : 'active';
    const expiresAt = complete ? now + KEEP_RESULT_MS : row.expires_at;
    const round = { result: play.result, round: play.round, actors: play.actors.map(actor => ({
      position: actor.position, hp: actor.hp, mp: actor.mp, statusBits: actor.statusBits ?? actor.battleStatus,
      battleIntValue: actor.battleIntValue, keepoutAttackTime: actor.keepoutAttackTime ?? actor.keepoutAtkTime,
      message: actor.message,
    })), controls: play.controls, ...(vitalLimits.length ? { vitalLimits } : {}) };
    const statements = [];
    const guard = stockRevisionGuards(writes);
    if (complete && value.stage && play.result === wire.NATIVE_BATTLE.result.left) {
      const location = value.stage;
      const partyId = value.teams[0].partyId;
      const source = await coopRecord(db, partyId, location.stageId);
      if (source?.revision === location.revision) {
        const progress = await coop.advanceCoopProgress(location.stageId, location.nodeId,
          JSON.parse(source.progress_json), env, now);
        check(progress, 'stage_changed');
        guard.sql += ' AND EXISTS (SELECT 1 FROM game_legion_runs WHERE party_id = ? AND stage_id = ? AND revision = ?)';
        guard.values.push(partyId, location.stageId, source.revision);
        statements.push(db.prepare(`UPDATE game_legion_runs SET progress_json = ?, revision = revision + 1
          WHERE party_id = ? AND stage_id = ? AND revision = ? AND changes() = 1`)
          .bind(JSON.stringify(progress), partyId, location.stageId, source.revision));
      }
    }
    const addRound = db.prepare(`INSERT INTO game_battle_rounds (match_id, sequence, payload_json)
      SELECT ?, ?, ? WHERE changes() = 1`).bind(row.id, value.frameSeq, JSON.stringify(round));
    const result = await db.batch([matchUpdate(db, row, value, status, now, expiresAt, guard), addRound, ...statements,
      ...battleStockStatements(db, writes, row.id, settlement, now), ...(rewards?.length
        ? dungeonRewardStatements(db, rewards, { matchId: row.id, settlement, partyId: value.teams[0].partyId, now }) : [])]);
    return updated(result[0]) ? { id: row.id, status, revision: row.revision + 1, expires_at: expiresAt } : null;
  }

  async function choosePlan(db, row, value, player, data, env, now) {
    let plan;
    try { plan = wire.decodeNativePlan(data.bodyBase64); } catch { throw new BattleError('invalid_plan', 400); }
    if (plan.round === value.round - 1 && value.previousPlans?.some(entry => entry.playerId === player.id && entry.body === data.bodyBase64)) return row;
    check(row.status === 'active' && plan.round === value.round, 'round_changed');
    const existing = value.plans.find(entry => entry.playerId === player.id);
    if (existing?.body === data.bodyBase64) return row;
    check(!existing, 'plan_already_submitted');
    // Gói lệnh giữ nguyên để gửi lại; chỉ đổi tọa độ đưa vào luật trận đấu chung.
    if (usesMirroredView(value, player.id)) plan.plans = plan.plans.map(mirrorCommand);
    const owned = new Map(ownedActors(value, player.id).map(actor => [actor.position, actor]));
    check(owned.size && plan.plans.every(command => {
      const actor = owned.get(command.position);
      return actor && (command.kind === 'none' || actor.hp > 0 && !actor.retired);
    }), 'invalid_plan', 403);
    await engine.validatePlans?.({ state: value.fight.state, actors: value.fight.actors, plans: plan.plans, now, env });
    value.plans.push({ playerId: player.id, body: data.bodyBase64, plans: plan.plans });
    // Một phiên bản cũ xác nhận đã vào trận bằng lệnh chiến đấu đầu tiên.
    const expiresAt = markReady(value, player, now);
    return !value.entry && allReady(value) ? settle(db, row, value, env, now)
      : updateMatch(db, row, value, 'active', now, expiresAt ?? row.expires_at);
  }

  function markReady(value, player, now) {
    if (!value.entry || value.entry.ready.includes(player.id)) return null;
    value.entry.ready.push(player.id);
    const ready=value.mode==='dungeon'
      ? value.entry.ready.includes(value.teams[0].leaderId)
      : value.entry.ready.length===value.teams.reduce((count,team)=>count+team.players.length,0);
    if(!ready)return null;
    const { firstRoundMs, maxRounds } = value.entry;
    value.deadline = now + firstRoundMs;
    delete value.entry;
    return value.deadline + (maxRounds + 2) * value.roundMs;
  }

  return async function handleBattle(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== PATH) return null;
    const method = request.method;
    if (method !== 'GET' && method !== 'POST') return json({ code: 'method_not_allowed' }, 405, { Allow: 'GET, POST' });
    const userId = request.headers.get('OAI-Authenticated-User-Id');
    if (!userId || userId.length > 512) return json({ code: 'authentication_required' }, 401);
    const expected = request.headers.get('X-Game-Account');
    if (expected !== userId) return json({ code: 'account_changed' }, 409);
    const rawRole = request.headers.get('X-Game-Role') ?? '';
    const roleId = Number(rawRole);
    if (!/^\d{1,10}$/.test(rawRole) || !validId(roleId)) return json({ code: 'invalid_role' }, 400);
    try {
      const db = env.DB;
      const player = await getMember(db, userId, roleId);
      check(player?.seen_at > 0 && await party.ownedRole(db, userId, roleId, true), 'role_inactive', 403);
      const now = clock();
      if (method === 'GET' && url.searchParams.has('spectate')) {
        const matchId=url.searchParams.get('spectate');
        if (!matchId) {
          const list=await db.prepare(`SELECT id,status,state_json FROM game_battle_matches WHERE status='active'
            AND expires_at>? AND json_extract(state_json,'$.mode')='pk' ORDER BY updated_at DESC LIMIT 30`).bind(now).all();
          return json({matches:list.results.map(row=>{const value=JSON.parse(row.state_json);return {id:row.id,round:value.round,
            challengerName:value.teams[0].players.find(p=>p.id===value.teams[0].leaderId)?.name,
            opponentName:value.teams[1].players.find(p=>p.id===value.teams[1].leaderId)?.name};}),serverTime:now});
        }
        check(ID.test(matchId),'invalid_action',400);
        const row=await db.prepare(`SELECT id,status,state_json FROM game_battle_matches WHERE id=? AND expires_at>?
          AND status IN ('active','finished','cancelled') AND json_extract(state_json,'$.mode')='pk'`).bind(matchId,now-KEEP_RESULT_MS).first();
        check(row,'match_not_found',404);const value=JSON.parse(row.state_json);
        if (url.searchParams.get('native')==='1') {
          const rawAfter=url.searchParams.get('after')??'0';check(/^\d{1,3}$/.test(rawAfter),'invalid_action',400);
          return respond(db,row,value,{...player,id:''},Number(rawAfter),now,wire,true);
        }
        return json({spectating:true,match:{...publicMatch(row,value,''),canRespond:false,canCancel:false},
          actors:(value.fight?.actors??[]).map(a=>({position:a.position,name:a.name,team:value.teams.findIndex(t=>t.players.some(p=>p.id===a.controllerId)),kind:a.modelType,
            hp:a.hp,mp:a.mp,maxHp:a.maxHp,maxMp:a.maxMp,retired:!!a.retired})),serverTime:now});
      }
      let data;
      let requestedId = url.searchParams.get('matchId');
      const rawAfter = url.searchParams.get('after');
      const after = rawAfter === null ? 0 : Number(rawAfter);
      check(requestedId === null || ID.test(requestedId), 'invalid_action', 400);
      check(rawAfter === null || /^\d{1,3}$/.test(rawAfter), 'invalid_action', 400);
      if (method === 'POST') {
        check(request.headers.get('Origin') === url.origin, 'invalid_origin', 403);
        data = validateCommand(await readCommand(request));
        requestedId = data.matchId ?? null;
        if (data.action === 'coop-claim') return json({ claim: await readCoopClaim(db, player, data.stageId, now, env), serverTime: now });
        if (data.action === 'coop-select') {
          const choice = await selectCoopReward(db, player, data, now);
          return json(choice.body, choice.status);
        }
        if (data.action === 'coop-board' || data.action === 'coop-exit') return await boardRequest(db, player, data, env, now);
        if (data.action === 'challenge' || data.action === 'coop' || data.action === 'dungeon') {
          const synchronized = request.headers.get('X-Game-Battle-Entry') === '1';
          let created;
          try {
            created = await requestMatch(db, player, data, env, now, synchronized);
          } catch (error) {
            if (!['dungeon','challenge'].includes(data.action) || error?.code !== 'player_busy_or_changed' ||
                (data.action!=='dungeon' && (await getMatch(db, player, clock(), null))?.status === 'active')) throw error;
            // Bản lưu của một đội viên có thể vừa thay đổi lúc dựng đội quái.
            const current = await getMember(db, userId, roleId);
            if (!current || current.map_id !== player.map_id) throw error;
            created = await requestMatch(db, current, data, env, clock(), synchronized, error.entryLineup);
          }
          const { row, value } = created;
          return respond(db, row, value, player, after, now, wire, !!value.entry || data.action==='dungeon');
        }
      }

      for (let attempt = 0; attempt < MAX_ROUND_RETRIES; attempt++) {
        const row = await getMatch(db, player, now, requestedId);
        if (!row) {
          check(!requestedId, 'match_not_found', 404);
          return json({ match: null, frames: [], serverTime: now });
        }
        const value = JSON.parse(row.state_json);
        let next;
        if (row.status === 'active' && value.deadline <= now) {
          if (value.entry) {
            value.reason = 'entry_timeout';
            next = await updateMatch(db, row, value, 'cancelled', now, now + KEEP_RESULT_MS);
          } else next = await settle(db, row, value, env, now);
        } else if (row.status === 'pending' && row.expires_at <= now) {
          value.reason = 'invitation_expired';
          next = await updateMatch(db, row, value, 'cancelled', now, now + KEEP_RESULT_MS);
        } else if (!data) {
          return await respond(db, row, value, player, after, now, wire,
            requestedId !== null || request.headers.get('X-Game-Battle-Entry') === '1');
        } else if (data.action === 'accept') {
          next = await acceptMatch(db, row, value, player, env, now);
        } else if (data.action === 'ready') {
          if (row.status !== 'active' || !value.entry || value.entry.ready.includes(player.id)) next = row;
          else {
            const expiresAt = markReady(value, player, now);
            next = await updateMatch(db, row, value, 'active', now, expiresAt ?? row.expires_at);
          }
        } else if (data.action === 'plan') {
          next = await choosePlan(db, row, value, player, data, env, now);
        } else {
          const leader = value.teams[0].leaderId;
          check(data.action === 'cancel' ? player.id === leader : player.id !== leader && requiredConsent(value).includes(player.id), 'consent_required', 403);
          const status = data.action === 'cancel' ? 'cancelled' : 'rejected';
          if (row.status === status) next = row;
          else {
            check(row.status === 'pending', 'match_changed');
            next = await updateMatch(db, row, value, status, now, now + KEEP_RESULT_MS);
          }
        }
        if (next) {
          // Người vừa chấp nhận có thể vào trận từ chính phản hồi đã xác lập đội hình.
          const includeFrames = requestedId !== null && (data?.action !== 'accept' || value.mode === 'pk');
          return await respond(db, next, value, player, after, now, wire, includeFrames);
        }
      }
      return json({ code: 'match_changed' }, 409);
    } catch (error) {
      if(error?.code==='invalid_legion')return json({code:error.code,error:error.message},409);
      if (error instanceof BattleError) return json({ code: error.code }, error.status);
      if (typeof error?.code === 'string' && /^(?:invalid|stage|level|party|coop|dungeon)_/.test(error.code)) {
        return json({ code: error.code, ...(typeof error.status === 'number' && error.status < 500 ? { error: error.message } : {}) },
          Number.isInteger(error.status) && error.status >= 400 && error.status <= 503 ? error.status : 409);
      }
      console.error('[Chiến đấu trực tuyến]', error?.name ?? 'Error', error?.message ?? 'Lỗi xử lý trận');
      return json({ code: 'battle_unavailable' }, 503);
    }
  };
}
