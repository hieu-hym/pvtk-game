import { isSharedMap, PRESENCE_TTL, recentPartyTrail } from './game-party.js';
import { partyPortals } from './party-portals.js';

// Đối chiếu lại đội, trưởng đội và lần gia nhập ngay trong giao dịch ghi.
const memberJoin = `FROM game_players actor JOIN game_party_members member ON member.player_id = actor.id
  JOIN game_parties party ON party.id = member.party_id WHERE actor.user_id = ? AND actor.id <> party.leader_id`;
const memberKey = "actor.role_id || '/' || member.party_id || '/' || party.leader_id || '/' || member.joined_at || '/' || party.follow_epoch";
export const partyWriteGuard = `(SELECT coalesce(group_concat(token, ';'), '') FROM (
  SELECT ${memberKey} AS token ${memberJoin} ORDER BY actor.role_id)) = ?`;

export function followHeader(value) {
  const ids = value?.split('/');
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
  return (ids?.length === 3 || ids?.length === 4 && /^\d{1,16}$/.test(ids[3])) && /^[1-9]\d{0,9}$/.test(ids[0]) && uuid.test(ids[1]) && uuid.test(ids[2])
    ? {roleId:Number(ids[0]), partyId:ids[1], leaderId:ids[2],epoch:Number(ids[3] ?? 0)} : null;
}

function canFollow(row, target, scope, now) {
  if (!scope || row.roleId !== scope.roleId || row.partyId !== scope.partyId || row.leaderId !== scope.leaderId ||
      scope.epoch !== row.epoch || row.leaderSeen <= now - PRESENCE_TTL || !isSharedMap(row.mapId) || !isSharedMap(row.leaderMap)) return false;
  const sameMap = target.mapId === row.mapId;
  if (row.mapId === row.leaderMap) {
    // Nhân vật gốc dừng trong bán kính một ô quanh đội trưởng.
    if (!sameMap || Math.hypot(row.x - row.leaderX, row.y - row.leaderY) <= 2) return false;
    const near = (x,y) => Math.max(Math.abs(target.x - x), Math.abs(target.y - y)) <= 1;
    if (near(row.leaderX,row.leaderY)) return true;
    // Đích đến vẫn hợp lệ trong lúc hình nhân vật đang chạy đến bước trưởng đội vừa đi.
    return JSON.parse(row.steps).some(([seq,mapId,x,y,at]) =>
      seq > row.cursor && mapId === row.mapId && at >= row.joinedAt && at >= now - PRESENCE_TTL && near(x,y));
  }
  const trail = recentPartyTrail(row.trail, row.partyId, row.leaderMap, now, row.epoch, row.mapId, row.joinedAt);
  const hop = trail?.filter(step => step.fromMap === row.mapId).at(-1);
  if (hop && !sameMap && target.mapId === hop.mapId && target.x === hop.x && target.y === hop.y) return true;
  if (hop && hop.npcId === null) return false;
  return (partyPortals[row.mapId] ?? []).some(([id, x, y, mapId, toX, toY, shownX, shownY]) => {
    if (mapId !== (hop?.mapId ?? row.leaderMap) || (hop && hop.npcId !== id)) return false;
    if (!sameMap) return target.mapId === mapId && target.x === toX && target.y === toY;
    // Hai vị trí của cùng một cổng: lúc dựng bản đồ và sau khi client dàn NPC.
    const approaches = (px, py) => Math.hypot(row.x - px, row.y - py) > 2 &&
      Math.max(Math.abs(target.x - px), Math.abs(target.y - py)) <= 1;
    return approaches(x, y) || (shownX !== undefined && approaches(shownX, shownY));
  });
}

export async function limitPartyMovement(db, userId, saveJson, position, scope, now) {
  const {results} = await db.prepare(`SELECT actor.role_id AS roleId, actor.map_id AS mapId, actor.x, actor.y,
    party.id AS partyId, party.leader_id AS leaderId, member.joined_at AS joinedAt, actor.id AS playerId,
    party.follow_epoch AS epoch, party.follow_steps AS steps, member.follow_sequence AS cursor,
    lead.map_id AS leaderMap, lead.x AS leaderX, lead.y AS leaderY, lead.seen_at AS leaderSeen,
    (SELECT json_extract(r.value,'$.mapName') FROM game_saves s, json_each(s.save_json,'$.characters') r
      WHERE s.user_id = actor.user_id AND json_extract(r.value,'$.id') = actor.role_id LIMIT 1) AS mapName,
    CASE WHEN actor.map_id <> lead.map_id THEN (SELECT json_extract(r.value,'$.partyTravel') FROM game_saves s,
      json_each(s.save_json,'$.characters') r WHERE s.user_id = lead.user_id AND json_extract(r.value,'$.id') = lead.role_id LIMIT 1) END AS trail
    FROM game_players actor LEFT JOIN game_party_members member ON member.player_id = actor.id
      LEFT JOIN game_parties party ON party.id = member.party_id LEFT JOIN game_players lead ON lead.id = party.leader_id
    WHERE actor.user_id = ? AND (actor.id <> party.leader_id OR actor.role_id = ?) ORDER BY actor.role_id`)
    .bind(userId, scope?.roleId ?? 0).all();
  const guard = results.filter(row => row.leaderId && row.leaderId !== row.playerId)
    .map(row => [row.roleId, row.partyId, row.leaderId, row.joinedAt, row.epoch].join('/')).join(';');
  if (!results.length) return {guard,saveJson,position,corrections:[]};
  const save = position ? null : JSON.parse(saveJson);
  const corrections = [];
  for (const row of results) {
    const target = position ? (position.roleId === row.roleId && position) : save.characters.find(role => role.id === row.roleId);
    if (!target) continue;
    if (target.mapId === row.mapId && target.x === row.x && target.y === row.y) continue;
    if (canFollow(row, target, scope, now)) continue;
    const location = {mapId:row.mapId,x:row.x,y:row.y};
    if (row.mapName !== null) location.mapName = row.mapName;
    corrections.push({roleId:row.roleId,...location});
    if (position) position = {...position,mapId:row.mapId,x:row.x,y:row.y};
    else {
      Object.assign(target, location);
      if (row.mapName === null) delete target.mapName;
    }
  }
  return {guard,saveJson:save && corrections.length ? JSON.stringify(save) : saveJson,position,corrections};
}
