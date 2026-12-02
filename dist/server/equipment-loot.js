import {configuredEquipmentLoot} from './loot-rules.js';
import {readLootSettings} from './loot-settings.js';
import { readPackedGameJson } from "./packed-game-data.js";

// Một lần xét rơi cho mỗi trận thắng; không nhân theo số quái.
export function rollEquipmentLoot(policy,boss,random=Math.random,groupId=0,mapId=0,monsterIds=[],settings,jewelry=false){
  return configuredEquipmentLoot(policy,boss,random,{groupId,mapId,monsterIds,jewelry},settings,rollBaseEquipmentLoot);
}
function rollBaseEquipmentLoot(policy, boss, random = Math.random) {
  const chance = random();
  let count = 0, pool = policy.items;
  if (boss) {
    if (chance < policy.boss.one) count = 1;
    else if (chance < policy.boss.one + policy.boss.two) count = 2;
    else if (chance < policy.boss.one + policy.boss.two + policy.boss.red) { count = 1; pool = policy.redWeapons.length ? policy.redWeapons : policy.items; }
  } else if (chance < policy.normal.one) count = 1;
  if (!pool.length) return [];
  const rows = new Map();
  for (let i = 0; i < count; i++) {
    const id = pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
    rows.set(id, (rows.get(id) || 0) + 1);
  }
  return [...rows].map(([id, quantity]) => ({ id, quantity }));
}

export async function equipmentLootRandom(seed) {
  const bytes = new DataView(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(seed)));
  let state = bytes.getUint32(0) || 1;
  return () => { state ^= state << 13; state ^= state >>> 17; state ^= state << 5; return (state >>> 0) / 4294967296; };
}
export async function prepareCoopEquipmentRewards(env, participants, {matchId,groupId,boss,seed,mapId=0,monsterIds=[]}) {
  const policy = await readPackedGameJson(env,'/data/equipment-loot-policy.json');
  const {settings}=policy.regional ? {} : await readLootSettings(env.DB);
  const rewards = [];
  for (const member of participants) {
    const items = rollEquipmentLoot(policy,boss,await equipmentLootRandom(`${seed}:${member.id}`),groupId,mapId,monsterIds,settings);
    if (items.length) rewards.push({userId:member.user_id,roleId:member.role_id,stageId:groupId,
      claimKey:matchId,name:'Vật phẩm rơi khi thắng trận',reward:{items:items.map(({id,quantity})=>[id,quantity]),choices:[],exp:0,petExp:0,coins:0,silver:0}});
  }
  return rewards;
}
