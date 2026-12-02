import { regionalBattleItemAllowed, regionalQuestEncounter, strengthenRegionalMonster } from './regional-loot.js';
import {readLootSettings} from './loot-settings.js';
import { rollEquipmentLoot } from "./equipment-loot.js";
import { readPackedGameJson } from './packed-game-data.js';

const sourcePath = '/data/team-dungeon-encounters-v1.json';
const dayShift = 8 * 60 * 60 * 1000;
const nativeRemote = 2;
const battleRadius = 3;
const maximumNumber = 2147483647;
const dungeonDay = now => new Date(now + dayShift).toISOString().slice(0, 10);

export class DungeonStageError extends Error {
  constructor(code, message, status = 409) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function requireDungeon(condition, code, message, status) {
  if (!condition) throw new DungeonStageError(code, message, status);
}

function active(role, id) {
  const quest = role?.quests?.active?.[id];
  return quest?.official ? quest : null;
}

function completed(catalog, role, id, now) {
  if (!catalog.quests[id]?.daily) return !!role.quests?.completed?.includes(id);
  const state = role.dailyActivity;
  if (!state) return !!role.quests?.completed?.includes(id);
  if (state.day >= dungeonDay(now)) return !!state.completed?.[id];
  const ongoing = catalog.keepDaily.some(chain => chain.includes(id) && chain.some(questId => active(role, questId)));
  const retainMaya = catalog.maya.includes(id) && (catalog.maya.some(questId => active(role, questId)) ||
    ![1846, 1863].some(questId => state.completed?.[questId] || role.quests?.completed?.includes(questId)));
  return !!((ongoing || retainMaya) && (state.completed?.[id] || role.quests?.completed?.includes(id)));
}

function countOwned(role, itemId, includePending = false) {
  const inventory = (role.inventory ?? []).reduce((sum, slot) => sum +
    (slot.slot >= 30 && slot.itemId === itemId ? slot.quantity || 1 : 0), 0);
  return inventory + (includePending ? (role.pendingLoot ?? []).reduce((sum, row) => sum + (row.id === itemId ? row.quantity : 0), 0) : 0);
}

function conditionMet(catalog, role, id, condition, now) {
  let result;
  switch (condition.type) {
    case 0: result = true; break;
    case 1: result = role.level >= condition.minimum; break;
    case 2: result = (active(role, id)?.counts?.[condition.monsterId] ?? 0) >= condition.required; break;
    case 7: result = countOwned(role, condition.itemId) >= condition.required; break;
    case 8: result = role.inventory?.some(item => item.slot < 30 && item.itemId === condition.itemId); break;
    case 9: result = completed(catalog, role, condition.missionId, now); break;
    case 10: result = !!active(role, condition.missionId); break;
    case 11: result = role.race === condition.value; break;
    case 12: result = role.mapId === condition.mapId; break;
    case 32: result = role.job === condition.value; break;
    default: return false;
  }
  return condition.not ? !result : !!result;
}

function npcQuestState(catalog, role, id, now) {
  if (completed(catalog, role, id, now)) return 1;
  if (!active(role, id)) return 8;
  const quest = catalog.quests[id];
  return quest?.submit.every(condition => conditionMet(catalog, role, id, condition, now)) ? 4 : 2;
}

function canCollect(catalog, role, drop, now) {
  const quest = catalog.quests[drop.missionId];
  return !!active(role, drop.missionId) || !!(quest && drop.prefetch && (quest.unlimited || !completed(catalog, role, drop.missionId, now)) &&
    (drop.collectDuringMission && active(role, drop.collectDuringMission) ||
      (quest.accept ?? []).filter(condition => ![7, 8].includes(condition.type)).every(condition =>
        conditionMet(catalog, role, drop.missionId, condition, now))));
}

function visible(catalog, role, npc, entry, group, now) {
  if (npc.localMayaStory && (active(role, 3220) || completed(catalog, role, 3220, now))) return false;
  if (group.weather?.length && !group.weather.some(id => active(role, id)) && group.weather.some(id => completed(catalog, role, id, now))) return false;
  if (npc.weatherRequires?.some(id => !completed(catalog, role, id, now) && !(npc.weatherActiveAllowed && active(role, id)))) return false;
  if (npc.local) return true;
  const [showMission, showMask, hideMission, hideMask] = npc.missionData ?? [];
  if (!(hideMission > 0 && (npcQuestState(catalog, role, hideMission, now) & hideMask)) &&
      (npc.always || showMission > 0 && (npcQuestState(catalog, role, showMission, now) & showMask))) return true;
  return entry.loot?.collection.some(drop => canCollect(catalog, role, drop, now) && countOwned(role, drop.itemId, true) < drop.required);
}

function distance(role, npc, roaming = npc.roams) {
  const dx = Math.max(0, Math.abs(role.x - npc.x) - (roaming ? npc.rangeX : 0));
  const dy = Math.max(0, Math.abs(role.y - npc.y) - (roaming ? npc.rangeY : 0));
  return Math.hypot(dx, dy);
}

function questMonster(catalog, roles, group, mapId, now) {
  const candidate = Object.keys(roles[0].quests?.active ?? {}).find(id => {
    const quest = catalog.quests[id];
    return quest?.shared && roles.every(role => active(role, id) && role.mapId === mapId &&
      (quest.unlimited || !completed(catalog, role, Number(id), now))) &&
      quest.submit.some(c => c.type === 2 && !c.not && group.monsters.includes(c.monsterId));
  });
  return candidate === undefined ? null : Number(candidate);
}

export async function loadDungeonEncounter(env, { mapId, groupId, partyId, roles, leaderRole, now = Date.now(), previous = null }) {
  const catalog = await readPackedGameJson(env, sourcePath);
  const entry = catalog.maps[mapId]?.groups[groupId];
  const group = catalog.groups[groupId];
  requireDungeon(entry && group, 'dungeon_encounter_unknown', 'Đội hình quái không thuộc phó bản hoặc nhiệm vụ hỗ trợ tổ đội.', 404);
  requireDungeon(roles.length >= 1 && roles.length <= 5 && roles.every(role => role?.mapId === mapId && role.hp > 0),
    'dungeon_wrong_map', 'Cả đội phải ở cùng bản đồ và đủ sinh lực.');
  // Đội trưởng chọn mục tiêu. Đội viên cùng bản đồ có thể vẫn đang chạy tới nơi.
  requireDungeon(Number.isFinite(leaderRole.x) && Number.isFinite(leaderRole.y),
    'dungeon_target_far', 'Chưa xác định được vị trí đội trưởng.');
  requireDungeon(roles.every(role => (role.battles?.cooldowns?.[groupId] ?? 0) <= now),
    'dungeon_respawn', 'Quái đang hồi sinh. Vui lòng chờ.');
  if (groupId >= 1712 && groupId <= 1728) requireDungeon(roles.every(role => !active(role, 2605)),
    'dungeon_solo_only', 'Ải này yêu cầu đi một mình.');
  let npcId = null;
  let missionId = null;
  let phase = null;
  if (groupId >= 30160 && groupId <= 30164) {
    requireDungeon(mapId === 824 && roles.every(role => active(role, 9100) &&
      (active(role, 9100).cross47Index ?? 0) === groupId - 30160), 'dungeon_chain_required', 'Cả đội cần nhận cùng nhiệm vụ và vượt từng ải theo thứ tự.');
    const keeper = entry.npcs.find(npc => npc.id === 112);
    requireDungeon(keeper && distance(leaderRole, keeper, false) <= battleRadius,
      'dungeon_target_far', 'Cả đội hãy trở lại cửa phó bản hợp tác.');
    npcId = keeper.id;
    missionId = 9100;
  } else if (catalog.bosses[groupId] && mapId === 14) {
    const boss = catalog.bosses[groupId];
    requireDungeon(distance(leaderRole, boss.npc, false) <= battleRadius && roles.every(role =>
      role.level >= 60 && active(role, boss.questId) && npcQuestState(catalog, role, boss.questId, now) === 2),
      'dungeon_boss_mission', 'Cả đội cần đạt cấp 60 và nhận nhiệm vụ săn boss tại sứ giả.');
    npcId = boss.npc.id;
    missionId = boss.questId;
  } else {
    if ([11918, 11921].includes(groupId)) requireDungeon(roles.every(role => countOwned(role, 5301) >= 1),
      'dungeon_entry_item', 'Mỗi thành viên cần một Thư Mời Thử Luyện.');
    if (groupId === 11962) requireDungeon(roles.every(role => role.palaceChallenge?.demonDefeatedDay === dungeonDay(now) ||
      role.battles?.last?.group === 11965 && role.battles.last.result === 2 &&
      Number.isFinite(Date.parse(role.battles.last.time)) && dungeonDay(Date.parse(role.battles.last.time)) === dungeonDay(now)),
    'dungeon_prerequisite', 'Cả đội phải đánh bại Yêu Thần trước khi thách đấu Thần Mặt Trời.');

    const origin = entry.origins.flatMap(row => row.locations.map(npc => ({ ...row, npc }))).find(row => {
      if(distance(leaderRole,row.npc,false)>battleRadius)return false;
      if(row.phase==='submit'){
        const evidence=leaderRole.partyQuestBattle;
        return partyId && evidence?.partyId===partyId && evidence.questId===row.missionId &&
          evidence.groupId===groupId && evidence.mapId===mapId && evidence.npcId===row.npc.id;
      }
      const quest=active(leaderRole,row.missionId);
      return quest?.origin?.mapId===mapId && quest.origin.npcId===row.npc.id;
    });
    const npc = entry.npcs.filter(npc => distance(leaderRole, npc) <= battleRadius &&
      visible(catalog, leaderRole, npc, entry, group, now)).sort((a, b) => distance(leaderRole, a) - distance(leaderRole, b))[0];
    const inherited = previous?.mapId === mapId && catalog.groups[previous.groupId]?.nextBattleGroupID === groupId &&
      (previous.phase === 'submit' || previous.missionId === null || !!active(leaderRole, previous.missionId));
    missionId = origin?.missionId ?? (inherited ? previous.missionId : questMonster(catalog, [leaderRole], group, mapId, now));
    phase = origin?.phase ?? (inherited ? previous.phase ?? null : null);
    // Đội trưởng chọn mục tiêu theo trạng thái của mình; máy chủ chia sẻ cùng một đội quái.
    requireDungeon(entry.dungeon || entry.field || missionId !== null || inherited, 'dungeon_quest_required', 'Cả đội cần nhận cùng nhiệm vụ săn quái.');
    requireDungeon(npc || origin || inherited, 'dungeon_target_far', 'Hãy đến cạnh mục tiêu hợp lệ trong phó bản.');
    npcId = origin?.npc.id ?? npc?.id ?? previous.npcId;
  }

  const ids = [...new Set(group.monsters.filter(id => id > 0))];
  const ai = ids.map(id => catalog.ai[id]).filter(Boolean);
  const skillIds = new Set(ai.flatMap(row => [...row.skill1, ...row.skill2]).filter(skill => skill?.id).map(row => `${row.id}:${row.level}`));
  const following = group.nextBattleGroupID > 0 && catalog.maps[mapId].groups[group.nextBattleGroupID] ? group.nextBattleGroupID : 0;
  return { mapId, groupId, battleType: nativeRemote, group, monsters: ids.map(id => {
    const monster = catalog.monsters[id];
    const hpMax = mapId === 14 ? catalog.bosses[groupId]?.monsterHp?.[id] : null;
    return hpMax ? {...monster,hpMax} : strengthenRegionalMonster(monster,mapId,catalog.equipmentPolicy.regional);
  }), ai,
    skills: [...skillIds].map(id => catalog.skills[id]), nextGroupId: following,
    scenarioData: { mapId, groupId, npcId, missionId, ...(phase ? { phase } : {}) } };
}

function settledCounter(value, increment = 1) {
  return Math.min(maximumNumber, (Number.isSafeInteger(value) && value > 0 ? value : 0) + increment);
}

function updateProgress(role, progress, path, after) {
  const keys = path.slice(0, -1);
  const key = path.at(-1);
  let current = role;
  for (const part of keys) current = current[part] ??= {};
  const before = current[key];
  if (before === after) return;
  if (after === undefined) delete current[key];
  else current[key] = after;
  progress.push({ path, ...(before === undefined ? {} : { before }), ...(after === undefined ? {} : { after }) });
}

async function lootRandom(matchId, playerId) {
  const key = new TextEncoder().encode(`${matchId}:${playerId}`);
  const data = await crypto.subtle.digest('SHA-256', key);
  let seed = new DataView(data).getUint32(0) || 1;
  return () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };
}

async function outstandingItems(db, member, loot) {
  const tracked = new Set([...(loot?.collection.map(row => row.itemId) ?? []), ...(loot?.tasks.map(row => row.id) ?? [])]);
  if (!tracked.size) return new Map();
  const { results } = await db.prepare(`SELECT json_extract(item.value, '$[0]') AS id, SUM(json_extract(item.value, '$[1]')) AS count
    FROM game_coop_rewards reward JOIN json_each(reward.reward_json, '$.items') item
    WHERE reward.user_id = ? AND reward.role_id = ? AND reward.claimed_at IS NULL
      AND json_extract(item.value, '$[0]') IN (${[...tracked].map(() => '?').join(',')}) GROUP BY json_extract(item.value, '$[0]')`)
    .bind(member.user_id, member.role_id, ...tracked).all();
  return new Map(results.map(({ id, count }) => [id, count]));
}

function rollLoot(catalog, role, group, drop, outstanding, now, random, settings, scope) {
  const boss = drop?.tier === 'boss' || group.monsters.some(id => catalog.monsters[id]?.monstertype >= 2);
  const policy = catalog.equipmentPolicy;
  const ids = group.monsters.filter(Boolean);
  const out = new Map(rollEquipmentLoot(policy,boss,random,scope.groupId,scope.mapId,ids,settings,scope.jewelry).map(({id,quantity})=>[id,quantity]));
  if (!drop) return out;
  const rolledTasks = new Map();
  const add = (id, quantity = 1) => {
    if (!rolledTasks.has(id)) rolledTasks.set(id,random() < (policy.regional?.taskChance ?? 1));
    if (rolledTasks.get(id) && regionalBattleItemAllowed(policy,id,scope)) out.set(id, (out.get(id) ?? 0) + quantity);
  };
  const owned = id => countOwned(role, id, true) + (out.get(id) ?? 0) + (outstanding.get(id) ?? 0);
  for (const id of group.monsters.filter(Boolean)) {

    for (const row of drop.collection) if (row.monsterIds.includes(id) && canCollect(catalog, role, row, now) && owned(row.itemId) < row.required) add(row.itemId);
  }

  for (const item of drop.tasks) {
    const required = Math.max(0, ...item.missions.filter(row => active(role, row.missionId)).map(row => row.required));
    const missing = required - owned(item.id);
    if (missing > 0) add(item.id, Math.min(missing, Math.max(1, item.quantity)));
  }
  return out;
}

export async function prepareDungeonSettlement(db, participants, { matchId, groupId, scenarioData, actors, now, win, env, petUids, lootSeed }, writes) {
  const catalog = await readPackedGameJson(env, sourcePath);
  const { mapId } = scenarioData;
  const {settings}=catalog.equipmentPolicy.regional ? {} : await readLootSettings(db);
  const encounter = catalog.maps[mapId]?.groups[groupId];
  const group = catalog.groups[groupId];
  if (!encounter || !group || scenarioData.groupId !== groupId) throw Error('Thiếu đội hình gốc khi lưu kết quả phó bản.');
  const killed = new Map();
  for (const id of group.monsters.filter(Boolean)) killed.set(id, (killed.get(id) ?? 0) + 1);
  const before = new Map(writes.map(row => [row.playerId, row]));
  const all = await Promise.all(participants.map(async member => {
    const row = before.get(member.id) ?? await db.prepare('SELECT revision, save_json AS saveJson FROM game_saves WHERE user_id = ?')
      .bind(member.user_id).first();
    const save = row && JSON.parse(row.saveJson);
    const role = save?.characters.find(candidate => candidate.id === member.role_id);
    if (!role) throw Error('Không tìm thấy nhân vật trong kết quả phó bản.');
    const progress = [...row.progress ?? []];
    const set = (path, next) => updateProgress(role, progress, path, next);
    const tally = win ? 'wins' : 'losses';
    set(['battles', tally], settledCounter(role.battles?.[tally]));
    set(['battles', 'cooldowns', String(groupId)], now + 1500);
    const hero = actors.find(actor => actor.controllerId === member.id && actor.modelType === 3);
    if (hero?.maxHp > 0) set(['hp'], hero.maxHp);
    if (hero?.maxMp >= 0) set(['mp'], hero.maxMp);
    const pet = actors.find(actor => actor.controllerId === member.id && actor.modelType === 4);
    const petIndex = petUids?.[member.id] == null ? -1 : role.inventory.findIndex(item => item.slot === 1 && item.pet?.uid === petUids[member.id]);
    if (petIndex >= 0 && pet?.maxHp > 0) set(['inventory', String(petIndex), 'pet', 'hp'], pet.maxHp);
    if (petIndex >= 0 && pet?.maxMp >= 0) set(['inventory', String(petIndex), 'pet', 'mp'], pet.maxMp);
    let reward = null;
    if (win) {
      const pending = role.partyQuestBattle;
      if (scenarioData.phase === 'submit' && pending?.questId === scenarioData.missionId &&
          pending.groupId === groupId && pending.mapId === mapId && pending.npcId === scenarioData.npcId) set(['partyQuestBattle'], undefined);
      const activity = role.dailyActivity;
      if (catalog.activityWin > 0 && activity?.day >= dungeonDay(now)) {
        set(['dailyActivity', 'progress', '24'], Math.min(catalog.activityWin, settledCounter(activity?.progress?.[24])));
      }
      for (const [id, count] of killed) set(['battles', 'kills', String(id)], settledCounter(role.battles?.kills?.[id], count));
      for (const [id, quest] of Object.entries(role.quests?.active ?? {})) {
        if (!quest.official) continue;
        for (const c of catalog.quests[id]?.submit ?? []) {
          if (c.type !== 2 || c.not || !killed.has(c.monsterId)) continue;
          const current = quest.counts?.[c.monsterId] ?? 0;
          set(['quests', 'active', id, 'counts', String(c.monsterId)], Math.min(c.required, current + killed.get(c.monsterId)));
        }
      }
      if (groupId >= 30160 && groupId <= 30164 && active(role, 9100) && (active(role, 9100).cross47Index ?? 0) === groupId - 30160) {
        set(['quests', 'active', '9100', 'cross47Index'], groupId - 30159);
      }
      const outstanding = await outstandingItems(db, member, encounter.loot);
      const policy = catalog.equipmentPolicy;
      const scope = {mapId,groupId,jewelry:regionalQuestEncounter(policy,mapId,scenarioData.missionId)};
      const loot = rollLoot(catalog, role, group, encounter.loot, outstanding, now, await lootRandom(lootSeed ?? matchId, member.id),settings,scope);
      for (const box of group.boxes) {
        const quest = active(role, box.missionId);
        if (box.legacyId) loot.delete(box.legacyId);
        if (!regionalBattleItemAllowed(policy,box.id,scope)) continue;
        if (!box.repeatVictory && quest?.dungeonBoxesGranted?.[box.id]) continue;
        loot.set(box.id, Math.max(loot.get(box.id) ?? 0, box.quantity));
        if (quest) set(['quests', 'active', String(box.missionId), 'dungeonBoxesGranted', String(box.id)], box.quantity);
      }
      reward = { userId: member.user_id, roleId: member.role_id, stageId: groupId, claimKey: matchId,
        name: 'Phần thưởng phó bản quân đoàn', reward: {
          ...group.battleRewards, ...(petUids?.[member.id] != null ? { petUid: petUids[member.id] } : { petExp: 0 }),
          silver: 0, items: [...loot], choices: [],
        } };
    }
    return { write: { playerId: member.id, userId: member.user_id, roleId: member.role_id, revision: row.revision,
      saveJson: JSON.stringify(save), items: row.items ?? [], progress,roles:row.roles??[] }, reward };
  }));
  return { writes: all.map(result => result.write), rewards: all.map(result => result.reward).filter(Boolean) };
}
