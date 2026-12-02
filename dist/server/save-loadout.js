import {site47UpgradePolicy} from './site47-upgrade-policy.js';
import { equipmentGroups, teacherGroups, skillAliases } from './save-loadout-catalog.js';
import { MAIN_HAND, OFF_HAND, equipmentSlots, weaponPairConflict } from './weapon-slots.js';

function indexGroups(groups) {
  const rows = new Map();
  for (const group of groups) for (const id of group.at(-1)) rows.set(id, group);
  return rows;
}
const teachers = indexGroups(teacherGroups);
const gear = indexGroups(equipmentGroups);
const slotsFor = equipmentSlots;
const record = value => value != null && typeof value === 'object' && !Array.isArray(value);
const nonnegative = value => Number.isSafeInteger(value) && value >= 0;
const levelSP = level => 5 * level * (level - 1);

function sameData(left, right) {
  if (left === right) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object' || Array.isArray(left) !== Array.isArray(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every(key => Object.hasOwn(right, key) && sameData(left[key], right[key]));
}

function validTraining(before, role) {
  const current = role.skills ?? {}, previous = before?.skills ?? {};
  if (!record(current) || !record(previous)) return sameData(current, previous) && !!before;
  // Chiêu nhập từ bản cũ chỉ được kế thừa từ bản máy chủ đã giữ.
  for (const [key, def] of Object.entries(role.importedSkillDefinitions ?? {})) {
    if (!Object.hasOwn(before?.importedSkillDefinitions ?? {}, key) || !sameData(def, before.importedSkillDefinitions[key])) return false;
  }
  if (role.careerBookUses !== before?.careerBookUses &&
      (!nonnegative(role.careerBookUses) || role.careerBookUses < (before?.careerBookUses ?? 0) || role.level < 50)) return false;
  const free = role.skillPoints ?? 0, spent = role.skillPointsSpent ?? 0;
  const previousTotal = (before?.skillPoints ?? 0) + (before?.skillPointsSpent ?? 0);
  const newBudget = levelSP(role.level) + (role.race === 0 && role.job === 1 ? 10 : 0);
  const budget = before && nonnegative(previousTotal) ? previousTotal + Math.max(0, levelSP(role.level) - levelSP(before.level)) : newBudget;
  if (!nonnegative(free) || !nonnegative(spent) || !nonnegative(free + spent) || free + spent > budget) return false;

  const priorRanks = new Map();
  const migrating = before && before.restoration?.careerSkills !== role.restoration?.careerSkills;
  for (const [key, rank] of Object.entries(previous)) {
    const id = Number(key), target = migrating ? (skillAliases.get(id) ?? id) : id;
    priorRanks.set(target, Math.max(rank, priorRanks.get(target) ?? 0));
  }
  const entries = Object.entries(current);
  let newPoints = 0;
  for (const [key, rank] of entries) {
    if (Object.hasOwn(previous, key) && previous[key] === rank) continue;
    const id = Number(key);
    if (!Number.isSafeInteger(id) || id <= 0 || String(id) !== key || !Number.isSafeInteger(rank) || rank <= 0) return false;
    const priorRank = priorRanks.get(id) ?? 0;
    if (migrating && priorRank === rank) continue;
    if (!before && id === 452 && rank === 1 && role.race === 0 && role.job === 1) continue;
    const rule = teachers.get(id);
    if (!rule || rank !== rule[0] || role.level < rule[1]) return false;
    if (!priorRank) {
      if (entries.length > 26) return false;
      newPoints += role.job === rule[4] ? rule[2] : rule[3];
    }
  }
  const priorSpent = before?.skillPointsSpent ?? 0;
  if (!before) return spent >= newPoints;
  if (nonnegative(priorSpent) && spent >= priorSpent + newPoints) return true;

  // Sách chuyển nghề hoàn toàn bộ SP, kể cả khi chọn lại đúng nghề cũ.
  if (role.level < 50 || !Number.isInteger(role.job) || role.job < 1 || role.job > 5) return false;
  const bookId = 41099 + role.job;
  const countBooks = owner => ownedItems(owner).reduce((sum, item) => sum + (item.itemId === bookId ? item.quantity ?? 1 : 0), 0);
  const observedReset = role.job !== before.job || countBooks(before) > countBooks(role) ||
    (nonnegative(role.careerBookUses) && role.careerBookUses > (before.careerBookUses ?? 0));
  // Phiên cũ có thể mua và dùng sách trước cùng một lần lưu. Việc quên chiêu đơn lẻ không hoàn SP.
  if (!observedReset && !(spent < priorSpent && role.careerBookUses == null && before.careerBookUses == null)) return false;
  let resetCost = 0;
  for (const [key, rank] of entries) {
    const rule = teachers.get(Number(key));
    if (!rule || rank !== rule[0] || role.level < rule[1]) return false;
    resetCost += role.job === rule[4] ? rule[2] : rule[3];
  }
  // Khi chỉ suy ra từ bản cũ, từng điểm sau hoán nghề phải khớp với toàn bộ bảng chiêu còn lại.
  return entries.length <= 26 && (observedReset ? spent >= resetCost : spent === resetCost);
}

function ownedItems(role) {
  if (!role) return [];
  const lists = [role.inventory, role.nativePersonalStorage?.items, role.nativeVipStorage?.items, role.nativeHighVipStorage?.items];
  if (Array.isArray(role.mobileWarehouses)) lists.push(...role.mobileWarehouses);
  const items = lists.filter(Array.isArray).flat().filter(record);
  // Quầy hiện hành chỉ tham chiếu ô trong túi. Có bản cũ giữ cả vật phẩm ngay trên quầy.
  for (const row of Array.isArray(role.nativeStall?.rows) ? role.nativeStall.rows : []) {
    if (record(row) && row.recordedDefinition && !(role.inventory ?? []).some(item =>
      item?.slot === row.slot && item?.itemId === row.itemId)) items.push(row);
  }
  return items;
}

// Các hệ số gốc chỉ có trong dữ liệu nhập cũ. Luồng nâng/khảm thật lưu thay đổi ở các trường riêng.
const importedFields = ['recordedDefinition','upgradeAscensionStar','ascensionStar','enchantPower1','enchantPowerValue1','enchantPower2','enchantPowerValue2','enchantLevel'];
function legacyGearFields(item) {
  if (item.pet) return [];
  const rule = gear.get(item.itemId), captured = item.recordedDefinition;
  if (!rule && !slotsFor(captured?.type).length) return [];
  const fields = importedFields.filter(key => item[key] != null);
  for (const [key,index] of [['star',2],['upgradeStar',3]]) {
    const value = item[key];
    if (value != null && (!nonnegative(value) || value > Math.max((index===3?site47UpgradePolicy[item.itemId]?.advancedStarMax:site47UpgradePolicy[item.itemId]?.starMax)??rule?.[index]??0, captured?.[key] ?? 0))) fields.push(key);
  }
  return fields;
}
function validImportedItems(oldItems, nextItems) {
  const priorById = new Map();
  for (const item of oldItems) {
    if (!legacyGearFields(item).length) continue;
    if (!priorById.has(item.itemId)) priorById.set(item.itemId, []);
    priorById.get(item.itemId).push(item);
  }
  for (const item of nextItems) {
    const fields = legacyGearFields(item);
    if (!fields.length) continue;
    const pool = priorById.get(item.itemId);
    const i = pool?.findIndex(old => fields.every(key => sameData(old[key], item[key])));
    if (i == null || i < 0) return false;
    pool.splice(i,1);
  }
  return true;
}

function worn(inventory) {
  const slots = new Map();
  for (const item of inventory ?? []) {
    if (!record(item) || !(item.slot >= 0 && item.slot < 30)) continue;
    if (!slots.has(item.slot)) slots.set(item.slot,[]);
    slots.get(item.slot).push(item);
  }
  return slots;
}
function validEquipment(before, role) {
  const oldItems = ownedItems(before), nextItems = ownedItems(role);
  if (!validImportedItems(oldItems, nextItems)) return false;
  const prior = worn(before?.inventory), next = worn(role.inventory);
  for (const [slot, items] of next) {
    const old = prior.get(slot) ?? [];
    if (sameData(old,items)) continue;
    if (!Number.isInteger(slot) || items.length !== 1) return false;
    const item = items[0];
    if ((item.quantity ?? 1) !== 1) return false;
    if (item.pet) {
      if (slot !== 1 || item.itemId !== 24) return false;
      continue;
    }
    const rule = gear.get(item.itemId), captured = item.recordedDefinition;
    if (!rule && !captured) return false;
    if (!slotsFor(captured?.type ?? rule?.[0]).includes(slot)) return false;
    if (old[0]?.itemId !== item.itemId && role.level < (captured?.reqLv ?? rule?.[1] ?? 0)) return false;

  }
  const main = next.get(MAIN_HAND)?.[0], off = next.get(OFF_HAND)?.[0];
  const equipmentType = item => item.recordedDefinition?.type ?? gear.get(item.itemId)?.[0];
  if (main && off && weaponPairConflict(main.itemId, equipmentType(main), off.itemId, equipmentType(off))) {
    // Bản lưu cũ có thể còn cặp sai khi túi đầy: giữ nguyên vật phẩm, vô hiệu ô phụ khi tính sức mạnh.
    // Không cho thay món, nâng/khảm hoặc sửa thuộc tính để duy trì cặp sai này.
    return sameData(prior.get(MAIN_HAND), next.get(MAIN_HAND)) && sameData(prior.get(OFF_HAND), next.get(OFF_HAND));
  }
  return true;
}

export function validLoadoutChanges(previousSave, incomingSave) {
  const roles = save => [...(save?.characters ?? []), ...(save?.deletedCharacters ?? []).filter(role => Number.isSafeInteger(role?.id) && role.id > 0)];
  const prior = new Map(roles(previousSave).map(role => [role.id, role]));
  for (const role of roles(incomingSave)) {
    const before = prior.get(role.id);
    if (!record(role) || !Number.isInteger(role.level) || role.level < 1 || role.level > 100 || !Array.isArray(role.inventory)) {
      if (before && sameData(before,role)) continue;
      return false;
    }
    // Hệ thống thần khí đã gỡ; không nhận trạng thái tăng sức mạnh gửi lại từ phiên cũ.
    const artifact = role.characterFeatures?.artifact;
    if (artifact && ((artifact.stage ?? 1) > 1 || (artifact.exp ?? 0) > 0 ||
        ['skills','decorations'].some(kind => Object.values(artifact[kind] ?? {}).some(level => Number(level) > 0)))) return false;
    if (!validTraining(before, role) || !validEquipment(before, role)) return false;
  }
  return true;
}
