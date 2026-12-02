import { regionalEquipmentLoot } from './regional-loot.js';

// Quy tắc dùng chung: tỷ lệ riêng tính trên mỗi trận thắng, ưu tiên nơi rơi cụ thể hơn.
export function configuredEquipmentLoot(policy,boss,random,context,settings,baseRoll){
 if(policy.regional)return regionalEquipmentLoot(policy,random,context);
 if(!settings&&!policy.longId&&!policy.excludedItemIds?.length)return baseRoll(policy,boss,random);
 settings??={};
 const excluded=new Set(policy.excludedItemIds);
 const rules=(settings.rules||[]).filter(r=>r.enabled!==false&&!excluded.has(r.itemId)),managed=new Set(rules.map(r=>r.itemId));
 const pool=[],longPool=[],red=policy.redWeapons.filter(id=>!managed.has(id)&&!excluded.has(id));
 for(const id of policy.items){
  if(managed.has(id)||excluded.has(id))continue;
  if(policy.longId&&id>=policy.longId.minId)longPool.push(id);
  else pool.push(id);
 }
 const normal=settings.normalChance??policy.normal.one,oldBoss=policy.boss.one+policy.boss.two+policy.boss.red,bossChance=settings.bossChance??oldBoss;
 const bossRates=oldBoss?Object.fromEntries(Object.entries(policy.boss).map(([k,v])=>[k,v/oldBoss*bossChance])):{one:bossChance,two:0,red:0};
 const out=pool.length||boss&&red.length?baseRoll({...policy,items:pool,redWeapons:red,normal:{one:normal},boss:bossRates},boss,random):[];
 // Xét một lần cho cả nhóm mã dài, rồi chọn đều một món trong nhóm.
 if(longPool.length&&random()<policy.longId.chance){
  const id=longPool[Math.floor(random()*longPool.length)];
  out.push({id,quantity:1});
 }
 const chosen=new Map();
 for(const rule of rules){
  if(rule.mapId&&rule.mapId!==context.mapId||rule.groupId&&rule.groupId!==context.groupId||rule.monsterId&&!context.monsterIds?.includes(rule.monsterId))continue;
  const score=(rule.mapId?1:0)+(rule.monsterId?2:0)+(rule.groupId?4:0),old=chosen.get(rule.itemId);
  if(!old||score>old.score)chosen.set(rule.itemId,{rule,score});
 }
 for(const{rule}of chosen.values())if(random()<rule.chance)out.push({id:rule.itemId,quantity:rule.quantity||1});
 const merged=new Map();for(const row of out)merged.set(row.id,(merged.get(row.id)||0)+row.quantity);
 return [...merged].map(([id,quantity])=>({id,quantity}));
}
