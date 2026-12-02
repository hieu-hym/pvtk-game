// Giữ một bảng luật cho chiến đấu dựng trên client và trên máy chủ.
export function regionalQuestEncounter(policy, mapId, missionId) {
  const routes = policy.regional?.questRoutes;
  if (!routes) return false;
  return policy.regional.maps[mapId] === 'jewelry' || !!(missionId && routes[missionId]);
}

function regionalPoolKey(region, mapId, jewelry) {
  return region.maps[mapId] ?? (jewelry ? 'jewelry' : 'other');
}

// Kiểm tra mọi vật phẩm phát từ trận, kể cả nhánh nhiệm vụ và rương cố định.
export function regionalBattleItemAllowed(policy, itemId, {groupId, mapId, jewelry}) {
  if (policy.excludedItemIds?.includes(itemId)) return false;
  const region = policy.regional;
  if (!region) return true;
  const zodiac = region.zodiacBoxes?.[itemId];
  if (zodiac) return zodiac.mapId === mapId && zodiac.groupId === groupId;
  if (region.zodiacLegacyBoxes?.includes(itemId)) return false;
  if (mapId === region.redMap) return policy.redWeapons.includes(itemId);
  if (policy.redWeapons.includes(itemId)) return false;
  const key = regionalPoolKey(region,mapId,jewelry);
  if (key !== 'other' || mapId === region.challengeMap && region.challengeGroups.includes(groupId)) {
    return region.pools[key].includes(itemId);
  }
  return !Object.entries(region.pools).some(([group,ids])=>group!=='other'&&ids.includes(itemId));
}

export function regionalEquipmentLoot(policy, random, {groupId, mapId, jewelry}) {
  const region = policy.regional;
  const bossChallenge = mapId === region.challengeMap && region.challengeGroups.includes(groupId);
  let pool, count;
  if (mapId === region.redMap) {
    pool = policy.redWeapons;
    count = random() < region.redChance ? 1 : 0;
  } else {
    const key = regionalPoolKey(region,mapId,jewelry);
    pool = region.pools[key];
    const draw = random();
    count = bossChallenge ? (draw < policy.boss.one ? 1 : draw < policy.boss.one + policy.boss.two ? 2 : 0)
      : draw < policy.normal.one ? 1 : 0;
  }
  if (!pool?.length || !count) return [];
  const quantities = new Map();
  for (let n=0;n<count;n++){
    const id=pool[Math.min(pool.length-1,Math.floor(random()*pool.length))];
    quantities.set(id,(quantities.get(id)||0)+1);
  }
  return [...quantities].map(([id,quantity])=>({id,quantity}));
}

export function strengthenRegionalMonster(monster, mapId, regional) {
  if (mapId !== regional?.redMap) return monster;
  const scaled = {...monster};
  const fields = ['hpMax','mpMax','speed','atkMin','atkMax','dodge','atk_str','atk_str_nearby','atk_str_range',
    'atk_agi','atk_agi_nearby','atk_agi_range','atk_magic','def_str','def_str_nearby','def_str_range',
    'def_agi','def_agi_nearby','def_agi_range','def_magic','hitrate','hitMagic','critical','ignoreCritical',
    'criticalDmg','ignore_back','ignore_magic_back','ignore_block','ignore_insight','ignore_touch','ignore_wil',
    'wil','tough','block','brkArmor','insight','def_field','back','magic_back','life_absorption',
    'mana_absorption','magic_penetration','newReflection'];
  for (const key of fields) {
    if (Number.isFinite(monster[key])) scaled[key] = Math.min(key === 'critical' ? 32767 : 2147483647, monster[key]*regional.monsterMultiplier);
  }
  return scaled;
}
