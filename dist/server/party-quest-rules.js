function hasCompleted(role, id) {
  return role.quests?.completed?.includes(id) ?? false;
}

function retainMaya(role, catalog) {
  const owned = role.quests?.active ?? {};
  const remembered = role.dailyActivity?.completed ?? {};
  return !!catalog.mayaReplayMissionIds?.some(id => owned[id]) ||
    ![1846, 1863].some(id => remembered[id] || hasCompleted(role, id));
}

function retainedQuest(role, id, catalog) {
  const owned = role.quests?.active ?? {};
  return !!catalog.retainedChains?.some(chain => chain.includes(id) && chain.some(member => owned[member])) ||
    !!catalog.mayaReplayMissionIds?.includes(id) && retainMaya(role, catalog);
}

function activeQuest(role, id, day, catalog) {
  if (role.dailyActivity?.day && role.dailyActivity.day < day && !retainedQuest(role, id, catalog)) return undefined;
  return role.quests?.active?.[id];
}

export function sharedQuestDone(role, id, day, catalog) {
  const daily = !!(catalog.quests[id]?.setting & 2) || !!catalog.dailyPrerequisites?.[id] ||
    !!catalog.dailyMissionIds?.includes(id);
  const state = role.dailyActivity;
  if (!daily || !state) return hasCompleted(role, id);
  if (state.day >= day) return (state.completed?.[id] ?? 0) > 0;
  return retainedQuest(role, id, catalog) && ((state.completed?.[id] ?? 0) > 0 || hasCompleted(role, id));
}

function started(role, id, day, catalog) {
  return !!activeQuest(role, id, day, catalog) || sharedQuestDone(role, id, day, catalog);
}

function countItem(role, id, equipped) {
  return (role.inventory ?? []).reduce((sum, item) => sum + (item.itemId === id && (item.slot < 30) === equipped ?
    item.quantity || 1 : 0), 0);
}

function conditionMet(role, questId, condition, day, catalog) {
  let met;
  switch (condition.type) {
    case 0: met = true; break;
    case 1: met = role.level >= condition.minimum; break;
    case 2: met = (activeQuest(role, questId, day, catalog)?.counts?.[condition.monsterId] || 0) >= condition.required; break;
    case 7: met = countItem(role, condition.itemId, false) >= condition.required; break;
    case 8: met = countItem(role, condition.itemId, true) > 0; break;
    case 9: met = sharedQuestDone(role, condition.missionId, day, catalog); break;
    case 10: met = !!activeQuest(role, condition.missionId, day, catalog); break;
    case 11: met = role.race === condition.value; break;
    case 12: met = role.mapId === condition.mapId; break;
    case 32: met = role.job === condition.value; break;
    default: return false;
  }
  return condition.not ? !met : met;
}

function questGate(role, quest, day, catalog) {
  const done = id => sharedQuestDone(role, id, day, catalog);
  return !(quest.unlessStarted ?? []).some(id => started(role, id, day, catalog)) &&
    (!quest.requireAnyDone?.length || quest.requireAnyDone.some(done)) &&
    !(quest.dailyExclusive ?? []).some(done);
}

export function sharedQuestComplete(role, quest, day, catalog) {
  if (!questGate(role, quest, day, catalog)) return false;
  const active = activeQuest(role, quest.id, day, catalog);
  if (quest.completion && active?.[quest.completion.field] !== quest.completion.value) return false;
  return (!!active?.official || (quest.setting & 1) && canAccept(role, quest, day, catalog)) &&
    quest.submitCondition.every(condition => conditionMet(role, quest.id, condition, day, catalog));
}

function stateMatches(role, id, mask, day, catalog) {
  if (sharedQuestDone(role, id, day, catalog)) return !!(mask & 1);
  const active = activeQuest(role, id, day, catalog);
  const quest = catalog.quests[id];
  if (active) return !!(mask & (quest && sharedQuestComplete(role, quest, day, catalog) ? 4 : 2));
  return !!(mask & 8);
}

export function sharedNpcEnabled(role, npc, day, catalog) {
  if (!npc || role.mapId !== npc.mapId) return false;
  const done = id => sharedQuestDone(role, id, day, catalog);
  if ((npc.hideAfter ?? []).some(done) ||
      (npc.unlessStarted ?? []).some(id => started(role, id, day, catalog)) ||
      (npc.weatherRequires ?? []).some(id => !done(id) && !(npc.weatherActiveAllowed && activeQuest(role, id, day, catalog)))) return false;
  const [startId, startMask, stopId, stopMask] = npc.missionData ?? [];
  const enabled = !!npc.enabled || (npc.enableAfter ?? []).some(done) ||
    (startId > 0 && stateMatches(role, startId, startMask, day, catalog));
  return enabled && !(stopId > 0 && stateMatches(role, stopId, stopMask, day, catalog));
}

function canAccept(role, quest, day, catalog) {
  if (!questGate(role, quest, day, catalog) || activeQuest(role, quest.id, day, catalog) ||
      (!quest.repeatable && sharedQuestDone(role, quest.id, day, catalog))) return false;
  const replacement = quest.prerequisiteReplacement;
  const useReplacement = replacement && sharedQuestDone(role, replacement.whenDone, day, catalog);
  return quest.acceptCondition.every(condition => conditionMet(role, quest.id,
    useReplacement && condition.type === 9 && condition.missionId === replacement.oldMissionId ?
      { ...condition, missionId: replacement.whenDone } : condition, day, catalog));
}

export function sharedQuestEligible(role, quest, npc, day, catalog) {
  if (!role?.quests || !quest || !npc || !canAccept(role, quest, day, catalog)) return false;
  const active = Object.keys(role.quests.active ?? {}).filter(id => activeQuest(role, Number(id), day, catalog));
  if (active.length >= 127) return false;
  const matchingNpc = quest.origins.find(origin => origin.mapId === npc.mapId && origin.npcId === npc.npcId);
  return sharedNpcEnabled(role, matchingNpc, day, catalog);
}
