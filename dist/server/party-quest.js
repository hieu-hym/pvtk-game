import { coopDay } from './coop-stage.js';
import { stockRevisionGuards } from './game-battle-stock.js';
import { partyQuestRewardStatements } from './game-coop-rewards.js';
import { activePlayer, PRESENCE_TTL, roleRecord } from './game-party.js';
import { readPackedGameJson } from './packed-game-data.js';
import { sharedNpcEnabled, sharedQuestComplete, sharedQuestEligible } from './party-quest-rules.js';

const path = '/api/game/party-quest';
const sourcePath = '/data/party-quests-v1.json';
const positive = value => Number.isSafeInteger(value) && value > 0 && value <= 2_147_483_647;
const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const fail = (code, error, status = 409) => json({ code, error }, status);
const busy = 'Hãy tập hợp đủ đội gần nhân vật giao nhiệm vụ và kết thúc các trận đang diễn ra.';

async function readQuest(request) {
  if (!request.body || request.headers.get('Content-Type')?.split(';', 1)[0].trim() !== 'application/json') return null;
  const reader = request.body.getReader();
  const bytes = new Uint8Array(1024);
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length)));
      if (length + value.length > bytes.length) {
        void reader.cancel().catch(() => {});
        return null;
      }
      bytes.set(value, length);
      length += value.length;
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

function turnIn(role, quest, catalog, day, now, current) {
  const id = quest.id;
  const debits = new Map();
  for (const rule of quest.submitCondition) if (rule.type === 7 && !rule.not) {
    debits.set(rule.itemId, (debits.get(rule.itemId) ?? 0) + rule.required);
  }
  for (const itemId of quest.expireItems ?? []) {
    debits.set(itemId, role.inventory.reduce((sum, row) => sum + (row.slot >= 30 && row.itemId === itemId ? row.quantity ?? 1 : 0), 0));
  }
  const items = [];
  const inventory = role.inventory.filter(item => {
    const count = item.slot >= 30 ? debits.get(item.itemId) : 0;
    if (!count) return true;
    const before = item.quantity ?? 1;
    const taken = Math.min(before, count);
    const remaining = before - taken;
    debits.set(item.itemId, count - taken);
    items.push({ slot: item.slot, itemId: item.itemId, before, remaining });
    if (remaining) item.quantity = remaining;
    return remaining > 0;
  });
  if ([...debits.values()].some(count => count > 0)) return null;

  const daily = role.dailyActivity;
  if (!daily || daily.day < day) return null;
  const after = structuredClone(daily);
  after.completed[id] = (after.completed[id] || 0) + 1;
  if (catalog.dailyMissionIds.includes(id) && !(quest.setting & 8) && !after.credited.includes(id)) {
    after.credited.push(id);
    after.progress[3] = Math.min(catalog.dailyQuestCreditCap, (after.progress[3] || 0) + 1);
  }
  for (const { id: activityId, frequency, endMissions, endRequires } of catalog.activities) {
    if (endMissions.includes(id) && (endRequires?.[id] ?? []).every(mission => after.completed[mission])) {
      after.taskTimes[activityId] = Math.min(Math.max(1, frequency), (after.taskTimes[activityId] || 0) + 1);
    }
  }
  const completed = role.quests.completed;
  const progress = [{ path: ['quests', 'active', String(id)], before: current },
    { path: ['dailyActivity'], before: daily, after }];
  if (!completed.includes(id)) progress.push({ path: ['quests', 'completed'], before: completed, after: [...completed, id] });

  const won = new Map();
  for (const { id: itemId, quantity } of quest.rewardItems) won.set(itemId, (won.get(itemId) ?? 0) + quantity);
  for (const [itemId, quantity] of Object.entries(current.dungeonBoxesGranted ?? {})) {
    const number = Number(itemId);
    won.set(number, Math.max(0, (won.get(number) ?? 0) - quantity));
  }
  if (quest.completion?.rewardDayField) {
    const key = quest.completion.rewardDayField;
    if (role[key] === day) won.clear();
    else progress.push({ path: [key], before: role[key], after: day });
  }
  if (quest.deferredRewardItems?.length) {
    const old = role.pendingMissionRewards;
    const deferred = quest.deferredRewardItems.map(item => ({ missionId: id, itemId: item.id, quantity: item.quantity, reason: 'missing-item-definition' }));
    progress.push({ path: ['pendingMissionRewards'], before: old, after: [...old ?? [], ...deferred] });
  }
  const rank = role.vipLevel2 ?? 0;
  const membership = role.nativeVipMembership;
  const vip = Number.isInteger(rank) && rank > 0 && rank <= 9 && (membership == null ||
    membership.version === 1 && Number.isSafeInteger(membership.expiresAt) && membership.expiresAt > now);
  const petUid = role.inventory.find(item => item.slot === 1)?.pet?.uid ?? null;
  const reward = { silver: quest.money2, coins: quest.money3,
    exp: Math.min(2_147_483_647, Math.floor(quest.exp * (vip ? 11 : 10) / 10)),
    petExp: petUid === null ? 0 : quest.petExp ?? quest.exp, petUid,
    items: [...won].filter(([, quantity]) => quantity > 0), choices: quest.selectItems.map(({ id, quantity }) => [id, quantity]) };
  role.inventory = inventory;
  delete role.quests.active[id];
  role.dailyActivity = after;
  // Sao chép theo thứ tự biên nhận để khớp khi trình duyệt hợp nhất hai lượt lưu.
  if (!completed.includes(id)) role.quests.completed = [...completed, id];
  for (const step of progress.slice(completed.includes(id) ? 2 : 3)) role[step.path[0]] = step.after;
  return { progress, items, reward };
}

export async function handlePartyQuest(request, env, now = Date.now()) {
  const url = new URL(request.url);
  if (url.pathname !== path) return null;
  if (request.method !== 'POST') return fail('method_not_allowed', 'Chỉ nhận yêu cầu chọn nhiệm vụ.', 405);
  const owner = request.headers.get('OAI-Authenticated-User-Id');
  if (!owner || owner.length > 512) return fail('authentication_required', 'Hãy đăng nhập để nhận nhiệm vụ theo đội.', 401);
  if (owner !== request.headers.get('X-Game-Account')) return fail('account_changed', 'Phiên đăng nhập đã thay đổi.');
  if (request.headers.get('Origin') !== url.origin) return fail('invalid_origin', 'Yêu cầu sai nguồn.', 403);
  const roleId = Number(request.headers.get('X-Game-Role'));
  if (!positive(roleId)) return fail('invalid_role', 'Nhân vật không hợp lệ.', 400);
  const data = await readQuest(request);
  if (!positive(data?.questId) || !Number.isInteger(data?.npcId) || data.npcId < 0 || data.npcId > 255) {
    return fail('invalid_quest', 'Nhiệm vụ hoặc nhân vật giao nhiệm vụ không hợp lệ.', 400);
  }
  const phase = data.phase ?? 'accept';
  if (phase !== 'accept' && phase !== 'submit') return fail('invalid_quest', 'Thao tác nhiệm vụ không hợp lệ.', 400);
  try {
    const db = env.DB;
    const player = await activePlayer(db, owner, roleId, now);
    if (!player?.shared_map) return fail('quest_map_required', busy);
    const { results: roster } = await db.prepare(`SELECT team.id AS party_id, team.leader_id, p.id, p.user_id, p.role_id,
        p.map_id, p.shared_map, p.seen_at
      FROM game_parties team JOIN game_party_members self ON self.party_id = team.id
      JOIN game_party_members member ON member.party_id = team.id JOIN game_players p ON p.id = member.player_id
      WHERE self.player_id = ? ORDER BY p.id <> team.leader_id, member.joined_at, p.id`).bind(player.id).all();
    if (roster[0]?.leader_id !== player.id) return fail('quest_leader_required', 'Đội trưởng nhận nhiệm vụ cho cả đội.', 403);
    if (roster.length < 2 || roster.length > 5 || roster.some(peer => !peer.shared_map ||
      peer.map_id !== player.map_id || peer.seen_at <= now - PRESENCE_TTL)) return fail('quest_party_required', busy);

    const catalog = await readPackedGameJson(env, sourcePath);
    const quest = catalog.quests[data.questId];
    const isNpc = origin => origin?.mapId === player.map_id && origin.npcId === data.npcId;
    const npc = phase === 'submit' ? isNpc(quest?.destination) && quest.destination : quest?.origins.find(isNpc);
    if (!npc) return fail('quest_not_shared', 'Nhiệm vụ này chưa hỗ trợ làm chung tại đây.', 404);
    const snapshots = await Promise.all(roster.map(peer => roleRecord(db, peer.user_id, peer.role_id)));
    if (snapshots.some(record => !record?.role)) return fail('quest_party_changed', busy);
    const day = coopDay(now);
    const ready = snapshots.map(({ role }) => role.mapId === npc.mapId && Math.hypot(role.x - npc.x, role.y - npc.y) <= (quest.distanceLimit ?? 10));
    if (ready.some(value => !value)) return fail('quest_party_location', busy);

    const startGroupId = quest[phase + 'BattleID'] || 0;
    const mapId = quest[phase + 'JumpMapID'];
    const jump = mapId > 0 ? { mapId, x: quest[phase + 'JumpMapGx'], y: quest[phase + 'JumpMapGy'] } : null;
    const result = revision => json({ revision, questId: quest.id, startGroupId, jump });
    const lead = snapshots[0].role.quests?.active?.[quest.id];
    if (phase === 'accept' && lead?.partyQuest?.partyId === roster[0].party_id) {
      if (snapshots.every(({ role }) => role.quests?.active?.[quest.id]?.official)) return result(snapshots[0].revision);
      return fail('quest_party_changed', 'Đội hình đã đổi. Các thành viên mới cần nhận cùng tuyến nhiệm vụ.');
    }
    const action = crypto.randomUUID();
    const writes = [];
    const rewards = [];
    for (const [index, record] of snapshots.entries()) {
      const { role, revision, save } = record;
      const peer = roster[index];
      const prior = role.quests?.active?.[quest.id];
      if (phase === 'submit') {
        if (!prior?.official || !sharedQuestComplete(role, quest, day, catalog)) {
          return fail('quest_incomplete', `Nhân vật ${role.name} chưa hoàn thành nhiệm vụ chung.`);
        }
        const completion = turnIn(role, quest, catalog, day, now, prior);
        if (!completion) return fail('quest_state_changed', 'Tiến độ ngày hoặc vật phẩm đã thay đổi. Hãy thử lại.');
        completion.progress[0].teamTurnIn = { member: index > 0, mapId: npc.mapId };
        if (startGroupId > 0) {
          const nextBattle = { questId: quest.id, groupId: startGroupId, partyId: peer.party_id,
            mapId: npc.mapId, npcId: npc.npcId, startedAt: now };
          completion.progress.push({ path: ['partyQuestBattle'], before: role.partyQuestBattle, after: nextBattle });
          role.partyQuestBattle = nextBattle;
        }
        writes.push({ userId: peer.user_id, roleId: peer.role_id, revision, saveJson: JSON.stringify(save),
          progress: completion.progress, items: completion.items });
        if (completion.reward.exp || completion.reward.petExp || completion.reward.silver || completion.reward.coins ||
          completion.reward.items.length || completion.reward.choices.length) {
          rewards.push({ userId: peer.user_id, roleId: peer.role_id, stageId: quest.id, claimKey: `nhiem-vu:${action}`,
            reward: completion.reward, name: 'Thưởng nhiệm vụ tổ đội' });
        }
        continue;
      }
      if (prior?.official && index > 0) continue;
      if (!sharedNpcEnabled(role, npc, day, catalog) || !sharedQuestEligible(role, quest, npc, day, catalog)) {
        return fail('quest_chain_mismatch', `Nhân vật ${role.name} chưa đủ điều kiện nhận cùng nhiệm vụ.`);
      }
      const accepted = { official: true, counts: {}, origin: { mapId: npc.mapId, npcId: npc.npcId },
        acceptedAt: new Date(now).toISOString(), partyQuest: { partyId: peer.party_id, member: index > 0 } };
      role.quests.active[quest.id] = accepted;
      const progress = [{ path: ['quests', 'active', String(quest.id)], after: accepted }];
      writes.push({ userId: peer.user_id, roleId: peer.role_id, revision, saveJson: JSON.stringify(save), progress, items: [] });
    }
    const primary = writes[0];
    const { sql, values } = stockRevisionGuards(snapshots.map(({ revision }, index) => ({ userId: roster[index].user_id, revision })));
    const validateRoster = ` AND EXISTS (SELECT 1 FROM game_parties WHERE id = ? AND leader_id = ?)
      AND (SELECT COUNT(*) FROM game_party_members WHERE party_id = ?) = ?
      AND (SELECT COUNT(*) FROM game_party_members member JOIN game_players p ON p.id = member.player_id
        WHERE member.party_id = ? AND p.map_id = ? AND p.shared_map = 1 AND p.seen_at > ?
        AND p.id IN (${roster.map(() => '?').join(', ')}) AND NOT EXISTS (
          SELECT 1 FROM game_battle_members bm JOIN game_battle_matches m ON m.id = bm.match_id
          WHERE bm.player_id = p.id AND m.status IN ('pending','active') AND m.expires_at > ?)) = ?`;
    const witness = `EXISTS (SELECT 1 FROM game_inventory_receipts WHERE user_id = ? AND revision = ?
      AND json_extract(items_json, '$.action') = ?)`;
    const saveWrite = (entry, condition, ...bindings) => db.prepare(`UPDATE game_saves SET revision = revision + 1,
      save_json = ?, updated_at = ? WHERE user_id = ? AND revision = ? ${condition}`)
      .bind(entry.saveJson, now, entry.userId, entry.revision, ...bindings);
    const receipt = entry => db.prepare(`INSERT INTO game_inventory_receipts (user_id, revision, role_id, items_json)
      SELECT ?, ?, ?, ? WHERE changes() = 1`)
      .bind(entry.userId, entry.revision + 1, entry.roleId, JSON.stringify({ items: entry.items, progress: entry.progress, action }));
    const teamId = roster[0].party_id;
    const write = saveWrite(primary, sql + validateRoster, ...values, teamId, player.id, teamId, roster.length,
      teamId, npc.mapId, now - PRESENCE_TTL, ...roster.map(peer => peer.id), now, roster.length);
    const batch = [write, receipt(primary), ...writes.slice(1).flatMap(entry => [
      saveWrite(entry, `AND ${witness}`, primary.userId, primary.revision + 1, action), receipt(entry),
    ]), ...partyQuestRewardStatements(db, rewards, { action, leadId: primary.userId, revision: primary.revision + 1, partyId: teamId, now })];
    const done = await db.batch(batch);
    if (done[0]?.meta?.changes < 1 || done[1]?.meta?.changes !== 1) return fail('quest_party_changed', 'Vị trí hoặc đội hình vừa thay đổi. Hãy chọn lại nhiệm vụ.');
    return result(primary.revision + 1);
  } catch (error) {
    console.error('[Nhận nhiệm vụ tổ đội]', error?.name, error?.message);
    return fail('quest_unavailable', 'Chưa nhận được nhiệm vụ cho tổ đội.', 503);
  }
}
