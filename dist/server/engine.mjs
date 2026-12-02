import { scoreCombatStats } from './combat-rating.js';
import { normalizePetSkillLimits, petSkillLimits } from './pet-skill-policy.js';
import { skillWeaponLabel } from './skill-weapon-label.js';
import { stripWeaponAdvancement, weaponWithoutAdvancement } from './weapon-advancement.js';
import { retiredItem } from './retired-items.js';
import { createNativeModules } from './native-source.mjs';
import { loadRoleCatalog } from './catalog.mjs';
import { titleStatRows, installTitleStatRules } from './title-stat-rules.js';
import { readPackedGameJson } from './packed-game-data.js';
import { MAIN_HAND, OFF_HAND, weaponPairConflict } from './weapon-slots.js';
import { createRoleAppearance } from './battle-appearance.mjs';

function ByteArray(input) {
  this.bytes = input ? Array.from(input) : [];
  this.position = 0;
}
Object.defineProperty(ByteArray.prototype, 'length', { get() { return this.bytes.length; } });
ByteArray.prototype.writeByte = function (value) { this.bytes[this.position++] = value & 255; };
ByteArray.prototype.writeShort = function (value) { this.writeByte(value >>> 8); this.writeByte(value); };
ByteArray.prototype.writeInt = function (value) { this.writeShort(value >>> 16); this.writeShort(value); };
ByteArray.prototype.writeUTF = function (value) {
  const bytes = new TextEncoder().encode(value);
  this.writeShort(bytes.length);
  this.writeBytes(bytes);
};
ByteArray.prototype.writeBytes = function (value, start = 0, count = 0) {
  const bytes = value instanceof ByteArray ? value.bytes : value;
  for (const byte of bytes.slice(start, count ? start + count : undefined)) this.writeByte(byte);
};
ByteArray.prototype.readUnsignedByte = function () {
  if (this.position >= this.length) throw new RangeError('Gói lệnh chiến đấu thiếu dữ liệu.');
  return this.bytes[this.position++];
};
ByteArray.prototype.readByte = function () { return (this.readUnsignedByte() << 24) >> 24; };
ByteArray.prototype.readShort = function () {
  return ((this.readUnsignedByte() << 24) | (this.readUnsignedByte() << 16)) >> 16;
};

const noop = () => {};
const bindings = {};
const noGraphics = new Proxy(function Surface() { return noGraphics; }, {
  get(target, key) {
    if (key === 'prototype') return target.prototype;
    if (key === 'then') return undefined;
    if (key === Symbol.toPrimitive) return () => 0;
    return noGraphics;
  },
  construct() { return {}; },
});
const nativeConsole = { log: noop, debug: noop, warn: noop, error: console.error };
function inherits(child, parent) {
  Object.setPrototypeOf(child, parent);
  child.prototype = Object.create(parent.prototype, { constructor: { value: child, writable: true } });
}
const egret = new Proxy({
  ByteArray,
  HashObject: function HashObject() {},
  Point: function Point(x = 0, y = 0) { this.x = x; this.y = y; },
}, { get(target, key) { return key in target ? target[key] : noGraphics; } });
const { factories, Long } = createNativeModules({
  egret, window: bindings, console: nativeConsole, eui: noGraphics, RES: noGraphics, pb: noGraphics,
  document: noGraphics, gs: {}, go: { isHKTNative: false }, __extends: inherits,
});
const timer = { serverTime: 0 };
const world = {
  myPlayer: null, isPreviewBeta: true, actors: new Map(),
  getModel(id) { return this.actors.get(id); },
  isVipOverDue(player) { return player.onlineVipExpiresAt !== null && player.onlineVipExpiresAt <= timer.serverTime; },
};
const modules = new Map([
  [3, { default: { sendNt: noop } }],
  [5, { default: world }],
  [16, { default: { timer } }],
  // Luồng miễn nhiễm khiêu khích của bản gốc gọi cả thông báo hệ thống.
  [62, { default: { addPromptMsg: noop, addSystemChat: noop } }],
  [113, { RoleGodData: { getPower: () => 0 } }],
  [179, { BookGroupModel: { getBookGroupPower: () => 0 } }],
]);
function native(id) {
  if (modules.has(id)) return modules.get(id);
  if (!factories[id]) return noGraphics;
  const module = { exports: {} };
  modules.set(id, module.exports);
  factories[id](module, module.exports, native);
  modules.set(id, module.exports);
  return module.exports;
}

const BattleRules = native(61).default;
const config = native(4).default;
const M = native(12).ModelConst;
const Model = native(31).MODEL_TYPE;
const Bag = native(33).default;
const Player = native(56).default;
const Pet = native(42).default;
const Monster = native(91).default;
const Item = native(32).default;
const Skill = native(57).default;
installTitleStatRules(Player.prototype,config.SKILL_TYPE_PASSIVE,model=>model.titleStatPowers??[]);
const nativePlayerGet = Player.prototype.get;
Player.prototype.get = function(key) {
  const value = nativePlayerGet.call(this,key);
  if (this.getType() !== Model.TYPE_PLAYER) return value;
  if (value <= 0 && key === M.LEFT_ATK_MIN) return 12;
  if (value <= 0 && key === M.LEFT_ATK_MAX) return 18;
  return value;
};
const Battle = native(251).default;
const BattleUtils = native(75).default;
const { Random, Tool } = native(8);
const MonsterAI = native(178).MonsterAI;
const roleAppearance = createRoleAppearance(M, Bag, Long);

export const FIRST_ROUND_MS = BattleRules.FIRST_ROUND_PLAN_TIME;
export const ROUND_DURATION_MS = BattleRules.NORMAL_ROUND_PLAN_TIME;
export const ROUND_LIMIT = BattleRules.MAX_ROUND;
export const RESULT_LEFT_WIN = BattleRules.RESULT_LEFT_WIN;
export const RESULT_RIGHT_WIN = BattleRules.RESULT_RIGHT_WIN;
export const RESULT_NONE = BattleRules.RESULT_NONE;
export const NATIVE_PK = BattleRules.PK;
export const NATIVE_REMOTE = BattleRules.REMOTE;

// Các chỉ số nhập từ bản gốc cũng tham gia tính PK.
const importedCombatFields = 'ignore_back ignore_magic_back ignore_block ignore_insight ignore_wil ignore_touch ignoreCritical criticalDmg atk_str_range atk_str_nearby atk_agi_range atk_agi_nearby def_str_range def_str_nearby def_agi_range def_agi_nearby'.split(' ');
const combatFields = new Set(('str con agi ilt wis level level2 speed atkMin atkMax atkType atk_time dodge atk_str atk_str_nearby atk_str_range atk_agi atk_agi_nearby atk_agi_range atk_magic def_str def_str_nearby def_str_range def_agi def_agi_nearby def_agi_range def_magic hitrate hitMagic critical ignoreCritical criticalDmg ignore_back ignore_magic_back ignore_block ignore_insight ignore_touch ignore_wil wil tough block brkArmor insight def_field back magic_back life_absorption mana_absorption magic_penetration newReflection forceHit heal_recovery mana_recovery recovery keepout_atk_time monstertype escapeRate escapeCond').split(' '));
const skillFields = new Set(('id level name type skillWeapon power1 powerValue1 power2 powerValue2 power3 powerValue3 skillAtkType area round atk_time useMP useHP anime1 anime2 anime3 position statusBit1 statusBit2 statusBit3 addLevel').split(' '));
const itemFields = new Set(('star upgradeStar attachPower attachValue attachDone type id name grade reqLv reqStr reqCon reqAgi reqIlt reqWis atkType atk_time atkMin atkMax atk agi def_str def_agi def_mag hitrate noKeepOut power1 powerValue1 power2 powerValue2 power3 powerValue3 power4 powerValue4 power5 powerValue5 power6 powerValue6 power7 powerValue7 bindPower1 bindPowerValue1 bindPower2 bindPowerValue2 attachCount itemSet durMax upgradeAscensionStar upgradeStar ascensionStar starNumber enchantPower1 enchantPowerValue1 enchantPower2 enchantPowerValue2 enchantLevel vipLevelReq autoBinding cssLeftChannel cssRightChannel cssLeftHasItem cssRightHasItem cssLeftPowerPer cssRightPowerPer cssLeftItemPower cssRightItemPower round area isUpgradeItem').split(' '));
const consumableFields = new Set('id name type reqLv power1 powerValue1 power2 powerValue2 round area vipLevelReq'.split(' '));
const limit = (value, minimum, maximum) => Math.max(minimum, Math.min(maximum, value));
const nativeValue = value => Number.isSafeInteger(value) ? limit(value, -2147483648, 2147483647) : 0;

function fields(record, keys) {
  return Object.fromEntries(Object.entries(record).filter(([key]) => keys.has(key)));
}
function fieldMap(values, names) {
  return Object.fromEntries(names.map((key, index) => [key, values[index]]));
}
function statFields(record) {
  return Object.fromEntries(Object.entries(fields(record, combatFields)).map(([key, value]) => [key, nativeValue(value)]));
}
function longString(value) {
  const text = value?.toString() ?? '0';
  if (!/^-?\d{1,20}$/.test(text)) return '0';
  return Long.fromString(text).toString();
}
function iconFields(source) {
  return Object.fromEntries(['icon1', 'icon2', 'icon3'].map(key => [key, longString(source[key])]));
}
function stringName(value) {
  if (typeof value !== 'string') throw new Error('Thiếu tên của thực thể chiến đấu.');
  return value;
}
function reviveSkill(definition) {
  const skill = Object.assign(new Skill(), skillFrom(definition));
  if (definition.extraPowers) skill.extraPowers = definition.extraPowers;
  return skill;
}
function skillFrom(definition) {
  const result = fields(definition, skillFields);
  // Chính xác khi dùng kỹ năng là tác động tức thời, theo bản ghi gốc của 3471.
  if (result.id === 3471 && result.power2 === 82 && result.statusBit2 === 4) result.statusBit2 = 0;
  if (Array.isArray(definition.extraPowers)) result.extraPowers = definition.extraPowers.map(row => row.slice());
  return result;
}
function skillFor(catalog, id, level, role) {
  const imported = role?.importedSkillDefinitions?.[id+':'+level];
  const definition = imported?.id === id && imported.level === level ? imported : catalog.skill(id, level);
  if (!definition) throw new Error('Thiếu dữ liệu kỹ năng ' + id + ' cấp ' + level + '.');
  return skillFrom(definition);
}

// Cấp kỹ năng trên trang bị cộng với cấp đã học theo danh mục bản game.
function roleSkills(role, catalog, equipment) {
  const learned = new Map(Object.entries(role.skills ?? {}).map(([id, level]) => [Number(id), skillFor(catalog, Number(id), level, role)]));
  const bonuses = new Map();
  for (const item of equipment) {
    const equipped = item.skill;
    if (!(equipped?.id > 0 && equipped.level > 0)) continue;
    const prior = bonuses.get(equipped.id);
    bonuses.set(equipped.id, { level: (prior?.level ?? 0) + equipped.level,
      definitions: [...(prior?.definitions ?? []), equipped],
      specific: prior?.specific ?? (catalog.equipmentSkillPriority?.(item.id) ? equipped : null) });
  }
  for (const [id, bonus] of bonuses) {
    const base = learned.get(id);
    const target = Math.min(22, (base?.level ?? 0) + bonus.level);
    const definitions = [...Object.values(role.importedSkillDefinitions ?? {}).filter(row => row.id === id),
      ...(base ? [base] : []), ...(catalog.skills?.(id) ?? []), ...bonus.definitions];
    const chosen = bonus.specific ?? definitions.filter(row => row.level <= target).sort((a, b) => b.level - a.level)[0];
    if (chosen) learned.set(id, { ...skillFrom(chosen), addLevel: Math.max(0, chosen.level - (base?.level ?? 0)) });
  }
  return [...learned.values()];
}

const baseCombatFields = ['def_str', 'def_agi', 'def_mag', 'atkMin', 'atkMax'];
// Các hệ và phạm vi khớp quy tắc tạo phù Ấn Linh trong bản web.
const sealFamilies = [
  [1, 2, 58, 28, 54, 24, 57, 27, 168, 173, 69, 39, 170],
  [5, 6, 59, 29, 54, 24, 57, 27, 168, 173, 69, 39, 170],
  [7, 8, 56, 26, 75, 45, 60, 30, 171, 172, 169, 173],
  [9, 10, 56, 26, 75, 45, 60, 30, 171, 172, 169, 173],
];
const percentSealPowers = new Set([2, 6, 8, 10, 24, 26, 27, 28, 29, 30, 39, 45]);
const largeSealPowers = new Set([58, 59, 60, 69, 75]);
const affixFields = ['power1', 'power2', 'power3', 'bindPower1', 'bindPower2', 'power4', 'power5', 'power6', 'power7'];
const advancedAffixFields = affixFields.slice(5);
const affixValueField = field => field.replace('Power', 'PowerValue').replace(/^power/, 'powerValue');
const scaledPetLevel = level => Math.max(1, level / 5);

function equipmentAffixes(catalog, base, entry, advanced, pet) {
  const values = advanced ? entry.upgradeAffixes : entry.affixes ?? entry.synthesisAffixes;
  const resolved = new Map();
  const slots = catalog.identification(base.id);
  for (const field of advanced ? advancedAffixFields : affixFields) {
    const selected = values?.[field];
    if (!selected || !Number.isSafeInteger(selected.value)) continue;
    if (!advanced && ![121, 131].includes(base[field])) continue;
    const allowed = slots.find(row => row.field === field)?.options?.some(option =>
      selected.power === (pet || option.power !== 66 ? option.power : 71) &&
      selected.value >= option.min && selected.value <= option.max);
    const synthesisBonus = !pet && !advanced && field === 'power1' && base[field] === 131 &&
      selected.power === 171 && selected.value === 9999;
    if (allowed || synthesisBonus) resolved.set(field, selected);
  }
  return resolved;
}

function selectedEquipmentSkill(base, entry, catalog) {
  const combinations = (base.combinUpSkillList ?? []).filter(Boolean);
  const chosen = entry.combinedSkill;
  if (chosen) {
    const exact = combinations.find(row => row.id === chosen.id && row.level === chosen.level);
    if (exact) return exact;
    // Các cấp bổ sung của cùng kỹ năng ghép có bảng mức riêng trong danh mục gốc.
    if (combinations.some(row => row.id === chosen.id)) {
      const allowed = catalog.combination(base.id, chosen.id, chosen.level);
      if (allowed) return catalog.skill(chosen.id, chosen.level);
    }
  }
  return base.skill ?? combinations.toSorted((a, b) => b.level - a.level)[0];
}

function validSealPower(rune, key, value) {
  const power = Number(key);
  const family = sealFamilies[(rune.seal_type - 1) % sealFamilies.length];
  if (!family?.includes(power) || !Number.isSafeInteger(value)) return false;
  const base = (rune.seal_type <= 4 ? 1 : 2) * (rune.seal_grade + 1);
  let maximum = base;
  if (power !== family[0]) {
    maximum = percentSealPowers.has(power) ? Math.ceil(base / 3) : base * (largeSealPowers.has(power) ? 10 : 2);
  }
  return value === rune.powers?.[key] || (value >= Math.max(1, Math.ceil(maximum / 2)) && value <= maximum);
}

function applySeals(catalog, item, entry) {
  const before = (item.cssLeftPowerPer || 0) + (item.cssRightPowerPer || 0);
  for (const side of ['Left', 'Right']) {
    const seal = entry.spiritSeals?.[side];
    if (!seal?.open || seal.basePercent !== catalog.sealPercent(side) || !Number.isSafeInteger(seal.basePercent)) continue;
    item['css' + side + 'Channel'] = true;
    item['css' + side + 'PowerPer'] = seal.basePercent;
    const rune = catalog.seal(seal.item?.itemId);
    const powers = rune ? Object.entries(seal.item.powers ?? rune.powers ?? {}) : [];
    const known = powers.length >= 1 && powers.length <= 4 &&
      powers.every(([key, value]) => validSealPower(rune, key, value));
    item['css' + side + 'HasItem'] = !!known;
    item['css' + side + 'ItemPower'] = known ? Object.fromEntries(powers) : {};
  }
  const after = (item.cssLeftPowerPer || 0) + (item.cssRightPowerPer || 0);
  if (after !== before) {
    for (const key of baseCombatFields) if (Number.isSafeInteger(item[key])) {
      item[key] = Math.min(32767, Math.trunc(item[key] * (100 + after) / (100 + before)));
    }
  }
}

function applyEquipmentInstance(catalog, base, item, entry, pet) {
  const ordinary = equipmentAffixes(catalog, base, entry, false, pet);
  const advanced = !pet && weaponWithoutAdvancement(base) ? new Map() : equipmentAffixes(catalog, base, entry, true, pet);
  if (!pet && advanced.size) {
    item.isUpgradeItem = true;
    for (const field of advancedAffixFields) item[field] = item[affixValueField(field)] = 0;
  }
  for (const [field, affix] of [...ordinary, ...advanced]) {
    item[field] = affix.power;
    item[affixValueField(field)] = affix.value;
  }
  if (pet && item.type === 41) {
    const original = base.petLevel || 1;
    const level = Number.isSafeInteger(entry.petEquipment?.level) && entry.petEquipment.level >= 1 && entry.petEquipment.level <= 100
      ? entry.petEquipment.level : original;
    const ratio = scaledPetLevel(level) / scaledPetLevel(original);
    for (const field of affixFields) {
      const value = affixValueField(field);
      const affix = ordinary.get(field) ?? advanced.get(field);
      if (affix) item[value] = limit(Math.ceil(affix.value * scaledPetLevel(level)), -32768, 32767);
      else if (item[field] && ![121, 131].includes(item[field])) item[value] = limit(Math.ceil((base[value] || 0) * ratio), -32768, 32767);
    }
    for (const key of baseCombatFields.slice(0, 3)) item[key] = Math.min(32767, Math.ceil((base[key] || 0) * ratio));
    if (base.skill && level >= (base.petLowLevel || 1)) {
      item.petGearSkillLevel = level === 100 ? 4 : Math.min(4, Math.max(base.petEquipSkillLevel || 0, Math.floor(level / 50)));
    }
  } else if (!pet) {
    const originalCoefficient = base.ascensionStar;
    item.ascensionStar = catalog.starRules.itemAscensionStar?.[base.id] ?? base.ascensionStar;
    const bound = !!(entry.bound || base.autoBinding);
    if (bound && item.ascensionStar && (entry.star !== undefined || originalCoefficient !== item.ascensionStar)) {
      let max = catalog.starRules.itemMax?.[base.id];
      if (max) max = Math.max(max, catalog.starRules.itemLegacyMax?.[base.id] ?? 18);
      else max = catalog.starRules.max;
      item.star = Number.isSafeInteger(entry.star) ? limit(entry.star, 0, max) : base.star;
      for (const key of baseCombatFields) if (Number.isSafeInteger(base[key]) && item.star) {
        item[key] = Item.getpowerValueAdd(base[key], item.ascensionStar, item.star, true, true);
      }
    }
    if (entry.spiritSeals) applySeals(catalog, item, entry);
  }
  const enchantment = catalog.enchantment(entry.enchantment?.itemId);
  if (enchantment) {
    item.enchantLevel = Number(enchantment.name?.match(/^([0-9]+)级/)?.[1]) || 0;
    item.enchantPower1 = enchantment.power2;
    item.enchantPowerValue1 = enchantment.powerValue2;
    item.enchantPower2 = enchantment.power3;
    item.enchantPowerValue2 = enchantment.powerValue3;
  }
  const skill = pet ? base.skill : selectedEquipmentSkill(base, entry, catalog);
  if (skill) item.skill = skillFrom(skill);
}

function equipmentFor(items, catalog, role, pet = false) {
  const cap = pet ? Bag.PET_BAG_SIZE : Bag.EQUIP_POS_END;
  const selected = [];
  const slots = new Set();
  const petEquipmentIdentities = new Set();
  for (const entry of items) {
    if (!entry || retiredItem(entry.itemId) || !Number.isInteger(entry.slot) || entry.slot < 0 || entry.slot >= cap || entry.pet || slots.has(entry.slot)) continue;
    const template = catalog.item(entry.itemId);
    const captured = entry.recordedDefinition;
    if (captured && (captured.id !== entry.itemId || !(captured.imported || pet && captured.type === 41))) {
      throw new Error('Dữ liệu trang bị nhập vào không khớp với vật phẩm.');
    }
    const base = stripWeaponAdvancement(captured ?? template);
    if (!base) throw new Error('Thiếu dữ liệu trang bị ' + entry.itemId + '.');
    const uid = pet ? entry.petEquipment?.uid : null;
    if (uid && petEquipmentIdentities.has(uid)) continue;
    if (uid) petEquipmentIdentities.add(uid);
    slots.add(entry.slot);
    const item = fields(base, itemFields);
    const slot = entry.slot;
    const durability = Number.isSafeInteger(entry.durability) ? Math.max(0, entry.durability) : base.durMax ?? 0;
    const expired = Number.isSafeInteger(entry.boxExpiresAt) && entry.boxExpiresAt <= role.time;
    item.slotPos = slot;
    item.quantity = Number.isSafeInteger(entry.quantity) && entry.quantity > 0 ? entry.quantity : 1;
    item.durability = durability;
    item.expireTime = Number.isSafeInteger(entry.boxExpiresAt) ? entry.boxExpiresAt : -1;
    item.status = (entry.bound ? Item.STATUS_BINDED : 0) | (expired ? Item.STATUS_VIP_TIME_OUT : 0);
    if (!entry.gemBroken) {
      for (const row of entry.gems ?? []) {
        const gem = row.grant ? catalog.grantedGem(row.grant) : catalog.item(row.itemId);
        if (!gem || !Number.isInteger(row.quantity) || row.quantity < 1 || !gem.power1 || gem.powerValue1 <= 0 ||
            gem.power2 || gem.power3 || item.attachPower && item.attachPower !== gem.power1) throw new Error('Dữ liệu khảm ngọc không hợp lệ.');
        item.attachDone = (item.attachDone ?? 0) + row.quantity;
        item.attachPower = gem.power1;
        item.attachValue = (item.attachValue ?? 0) + gem.powerValue1 * row.quantity;
      }
      const capacity = entry.socketCapacity === 30 ? Math.max(30, item.attachCount ?? 0) : item.attachCount ?? 0;
      if (item.attachDone > capacity || item.attachValue > 32767) throw new Error('Số bảo thạch vượt giới hạn trang bị.');
    }
    for (const key of ['upgradeAscensionStar','upgradeStar','ascensionStar','star','enchantPower1','enchantPowerValue1','enchantPower2','enchantPowerValue2','enchantLevel']) {
      if (Number.isInteger(entry[key]) && !(weaponWithoutAdvancement(base) && key.startsWith('upgrade'))) item[key] = nativeValue(entry[key]);
    }
    const changes = {...entry};
    if (captured && changes.star === captured.star) delete changes.star;
    applyEquipmentInstance(catalog, base, item, changes, pet);
    if (captured && !pet && template) {
      const before = captured.ascensionStar;
      const after = item.ascensionStar;
      const previousStar = captured.star || 0;
      const nextStar = item.star || 0;
      if (before !== after || previousStar !== nextStar) {
        const bound = !!(entry.bound || captured.autoBinding);
        const factor = (100 + (captured.cssLeftPowerPer || 0) + (captured.cssRightPowerPer || 0)) / 100;
        for (const key of baseCombatFields) if (Number.isSafeInteger(captured[key]) && Number.isSafeInteger(template[key])) {
          const previous = Math.trunc(Item.getpowerValueAdd(template[key],before,previousStar,bound,true)*factor);
          const next = Math.trunc(Item.getpowerValueAdd(template[key],after,nextStar,bound,true)*factor);
          item[key] = Math.min(32767,captured[key]+next-previous);
        }
      }
    }
    selected.push(item);
  }
  return selected;
}

// Dùng quy tắc ghép chồng của bản lưu để xác minh đúng bản thể vật phẩm khi trừ kho.
export function consumableIdentity(instance) {
  const fields = Object.keys(instance).sort().filter(key => !['slot', 'quantity', 'bound'].includes(key));
  return JSON.stringify(Object.fromEntries([...fields.map(key => [key, instance[key]]), ['bound', !!instance.bound]]));
}

function consumablesFor(inventory, catalog) {
  const slots = new Map();
  for (const entry of inventory) {
    if (!Number.isInteger(entry.slot) || entry.slot < Bag.BAG_START || entry.slot > Tool.MAX_VALUE_byte || entry.pet) continue;
    const base = catalog.item(entry.itemId);
    if (!base || !Item.prototype.isCanUse.call(base, Item.CAN_USE_BATTLE)) continue;
    const quantity = entry.quantity ?? 1;
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > (base.stackNum || 1)) continue;
    if (slots.has(entry.slot)) throw new Error('Bản lưu có nhiều vật phẩm ở cùng ô túi đồ.');
    const expireTime = Number.isSafeInteger(entry.boxExpiresAt) ? entry.boxExpiresAt : -1;
    slots.set(entry.slot, {
      ...fields(base, consumableFields), slotPos: entry.slot, quantity, expireTime,
      status: (entry.bound ? Item.STATUS_BINDED : 0) |
        (entry.stallLocked ? Item.STATUS_SHOP_LOCKED : 0) | (entry.selling ? Item.STATUS_SELLING : 0),
      identity: consumableIdentity(entry),
    });
  }
  return [...slots.values()];
}

function selectedTitleId(role) {
  return role.activeTitleId ?? role.activeTitle ?? role.selectedTitleId ?? role.titleId;
}

function roleVipAt(role, now) {
  const active = !role.nativeVipMembership || role.nativeVipMembership.expiresAt > now;
  return active ? Math.max(0, Math.min(9, Math.trunc(role.vipLevel2 ?? 0))) : 0;
}

async function loadBattleFeatures(env) {
  // Client nạp bản gốc trước, rồi bổ sung các cấp thiên phú và thần khí đã ghi nhận.
  const sources = await Promise.all(['city-character-v1', 'community-growth'].map(
    name => readPackedGameJson(env, '/data/' + name + '.json')
  ));
  const tables = { talents: new Map(), skills: new Map(), decorations: new Map() };
  for (const source of sources) {
    for (const row of source.talents) tables.talents.set(row.rankId + ':' + row.rankLevel, row.attrib);
    for (const kind of ['skills', 'decorations']) {
      for (const row of source.artifact[kind]) tables[kind].set(row.type + ':' + row.lv, row.attribute);
    }
  }
  return tables;
}

function featurePowers(role, features) {
  const state = role.characterFeatures;
  if (!state || !features) return Object.entries(role.importedRolePowers ?? {}).map(([id,value]) => [Number(id),value]);
  const totals = new Map(Object.entries(role.importedRolePowers ?? {}).map(([id,value]) => [Number(id),value]));
  for (const kind of ['talents']) {
    const levels = kind === 'talents' ? state.talents : state.artifact?.[kind];
    for (const [id, level] of Object.entries(levels ?? {})) {
      if (typeof level !== 'number' && typeof level !== 'string') continue;
      // Bản lưu cũ có thể chứa cấp chưa có dữ liệu. Chỉ cộng thuộc tính xác định được.
      for (const { k, v } of features[kind].get(id + ':' + level) ?? []) {
        totals.set(k, (totals.get(k) ?? 0) + v);
      }
    }
  }
  return [...totals];
}

function actorRole(spec, catalog, features, index, now) {
  const role = spec.role;
  if (!Number.isInteger(role.level) || !Array.isArray(role.baseStats) || role.baseStats.length !== 5 ||
      !role.baseStats.every(Number.isSafeInteger)) {
    throw new Error('Bản lưu nhân vật thiếu thuộc tính chiến đấu hợp lệ.');
  }
  // Thuộc tính gốc trong bản lưu có thể vượt số 16 bit. Bộ tính trận dùng số 32 bit.
  const baseStats = role.baseStats.map(nativeValue);
  let equipment = equipmentFor(role.inventory ?? [], catalog, { time: now });
  const main = equipment.find(item => item.slotPos === MAIN_HAND);
  const off = equipment.find(item => item.slotPos === OFF_HAND);
  if (weaponPairConflict(main?.id, main?.type, off?.id, off?.type)) equipment = equipment.filter(item => item !== off);
  const skills = roleSkills(role, catalog, equipment);
  const title = role.importedTitle?.id === selectedTitleId(role) ? role.importedTitle : catalog.title(selectedTitleId(role));
  const candy = role.boxCandyBuff;
  const itemSetData = [];
  const sets = new Map();
  for (const item of equipment) {
    const id = 255 & item.itemSet;
    if (id) sets.set(id, (sets.get(id) ?? 0) + 1);
  }
  for (const [setId, worn] of sets) {
    const set = catalog.set(setId);
    for (const bonus of set?.bonuses ?? []) {
      const count = bonus.count ?? bonus.required ?? bonus.pieces;
      const power = bonus.power ?? bonus.powerId;
      const value = bonus.value ?? bonus.powerValue;
      if ([count,power,value].every(Number.isSafeInteger) && worn >= count &&
          roleVipAt(role, now) >= (bonus.vipLevel ?? 0)) itemSetData.push((setId << 4) | count, power, value);
    }
  }
  return {
    kind: spec.kind, id: spec.id ?? index + 1, controllerId: spec.controllerId ?? null, roleId:spec.roleId??role.id,
    ...(spec.legion ? { legion: true } : {}),
    position: spec.position, name: stringName(role.name), ...roleAppearance(role, equipment, catalog, now),
    stats: { ...Object.fromEntries(importedCombatFields.map(key => [key, nativeValue(role.importedCombatModifiers?.[key])])),
      ...fieldMap(baseStats,['str','con','agi','ilt','wis']), level: role.level, level2: role.level2 ?? 0 },
    sex: role.sex, race: role.race, job: role.job, equipment, skills, itemSetData,
    consumables: consumablesFor(role.inventory ?? [], catalog),
    vipLevel: roleVipAt(role, now), vipExpiresAt: role.nativeVipMembership?.expiresAt ?? null,
    featurePowers: featurePowers(role, features),
    ...(candy && [1, 3, 5, 7, 9].includes(candy.power) && Number.isSafeInteger(candy.expiresAt) && candy.expiresAt > now
      ? { candy: { power: candy.power, expiresAt: candy.expiresAt } } : {}),
    ...(title ? { title: [title.power1,title.value1,title.power2,title.value2],titlePowers:titleStatRows(title) } : {}),
    hp: role.hp, mp: role.mp, auto: role.autoSkillIds ?? [], initiative: role.initiativeSkillId ?? -1,
  };
}

function petSkillRows(pet, catalog, equipment) {
  const saved = new Map();
  for (const skill of [...(pet.innateSkillList ?? []), ...(pet.skills ?? [])]) {
    if (!skill || !Number.isInteger(skill.id) || skill.id <= 0 || !Number.isInteger(skill.level) || skill.level <= 0) continue;
    const existing = saved.get(skill.id);
    if (!existing || skill.level >= existing.level) saved.set(skill.id, skill);
  }
  const bonuses = new Map();
  for (const item of equipment) if (item.skill && item.petGearSkillLevel > 0) {
    bonuses.set(item.skill.id, (bonuses.get(item.skill.id) ?? 0) + item.petGearSkillLevel);
  }
  const known = [];
  for (const id of new Set([...saved.keys(), ...bonuses.keys()])) {
    const recorded = saved.get(id);
    const gearLevels = catalog.equipmentPetSkills(id);
    let bonus = 0;
    let level = recorded?.level ?? 0;
    let definition;
    if (gearLevels) {
      const added = Number.isSafeInteger(recorded?.addLevel) && recorded.addLevel > 0 ? recorded.addLevel : 0;
      const oldGear = pet.recordedEquipmentSkillBonuses?.[id];
      const original = Math.max(0, level - added);
      bonus = (bonuses.get(id) ?? 0) + Math.max(0, added - (Number.isSafeInteger(oldGear) ? oldGear : 0));
      if (original + bonus <= 0) continue;
      level = Math.min(petSkillLimits.maxLevel, original + bonus);
      bonus = Math.max(0, level - original);
      definition = gearLevels.get(level);
    }
    definition ??= recorded && catalog.skill(id, recorded.level);
    if (!definition) throw new Error('Thiếu dữ liệu kỹ năng thú cưng ' + id + ' cấp ' + level + '.');
    const skill = skillFrom(definition);
    skill.name = catalog.petSkillName?.(skill.name) ?? skill.name;
    known.push({ ...skill, isLearnByBook: !!recorded?.isLearnByBook, ...(bonus > 0 ? { addLevel: bonus } : {}) });
  }
  return known;
}

function actorPet(spec, owner, catalog, index, now) {
  const savedPet = spec.role.inventory?.find(item => item.slot === Bag.PET_POS && item.pet)?.pet;
  const pet = savedPet && structuredClone(savedPet);
  normalizePetSkillLimits(pet);
  if (!pet || !Number.isInteger(spec.petPosition) || Number.isSafeInteger(pet.expiresAt) && pet.expiresAt <= now || pet.hp === 0) return null;
  const baseStats = pet.baseStats ?? pet.attributes;
  if (!Array.isArray(baseStats) || baseStats.length !== 5 || !baseStats.every(Number.isSafeInteger)) {
    throw new Error('Bản lưu thú cưng thiếu thuộc tính chiến đấu hợp lệ.');
  }
  const profile = catalog.pet(pet.templateId || pet.model, pet.catalogKey);
  const source = profile?.baseline ?? profile ?? {};
  const current = key => Number.isSafeInteger(pet[key]) ? pet[key] : source[key];
  const equipment = equipmentFor(pet.equipment ?? [], catalog, { time: now }, true);
  const recorded = pet.recordedSnapshotVitals;
  if (recorded && ![recorded.hpMax, recorded.mpMax].every(value =>
    Number.isSafeInteger(value) && value > 0 && value <= 2_147_483_647)) {
    throw new Error('Giới hạn sinh lực hoặc pháp lực thú cưng trong bản lưu không hợp lệ.');
  }
  return {
    kind: 'pet', roleId:owner.roleId,petUid:pet.uid,id: 2_000_000 + index, ownerId: owner.id, controllerId: owner.controllerId, position: spec.petPosition,
    name: stringName(catalog.petName?.(pet.name) ?? pet.name), icon1: longString(pet.icon), icon2: '0', icon3: '0', iconPet: pet.headIcon ?? source.headIcon ?? 0,
    bornStatus: longString(pet.bornStatus ?? source.bornStatus), modelForPet: pet.model ?? source.model ?? -1,
    stats: { ...fieldMap(baseStats,['str','con','agi','ilt','wis']), level: pet.level, level2: pet.level2 ?? 0,
      atkMin: current('attackMin'), atkMax: current('attackMax'), atkType: current('attackType'),
      // Pet đọc hai giá trị gốc ở trường riêng, không dùng phần cộng của nhân vật.
      petAtkTime: (current('attackTimes') ?? 1) - 1, petHitrate: current('hit') ?? 0 },
    hp: pet.hp, mp: pet.mp, ...(recorded ? { recordedVitals: { hpMax: recorded.hpMax, mpMax: recorded.mpMax } } : {}),
    job: pet.job, skills: petSkillRows(pet, catalog, equipment), equipment,
    auto: pet.autoSkills ?? [], initiative: pet.initiativeSkill ?? -1,
  };
}

function actorMonster(spec) {
  const profile = spec.profile;
  const ai = spec.ai;
  const skillById = new Map(spec.skills?.map(row => [row.id + ':' + row.level, row]) ?? []);
  function aiSkill(row) {
    if (!row?.id) return null;
    const source = skillById.get(row.id + ':' + row.level);
    if (!source) throw new Error('Thiếu kỹ năng gốc của quái ' + row.id + '.');
    return skillFrom(source);
  }
  return {
    kind: 'monster', id: spec.id ?? profile.id, position: spec.position,
    name: stringName(profile.name), ...iconFields(profile), statusBits: '0',
    bornStatus: longString(profile.bornStatus), coefficient: spec.coefficient,
    stats: statFields(profile), hpMax: profile.hpMax, mpMax: profile.mpMax,
    ai: ai ? { conType: ai.conType, conValue: ai.conValue, msg: ai.msg, targetType: ai.targetType,
      skill1: ai.skill1.map(aiSkill), skill2: ai.skill2.map(aiSkill), id: ai.id } : null,
  };
}

function addScenario(scenario, definitions, startSlot) {
  const source = scenario.group;
  const byId = new Map(scenario.monsters.map(monster => [monster.id, monster]));
  const ai = new Map(scenario.ai.map(actor => [actor.id, actor]));
  source.monsters.forEach((id, index) => {
    if (!id) return;
    const profile = byId.get(id);
    if (!profile) throw new Error('Thiếu dữ liệu đội hình gốc.');
    const actorId = 1_000_000 + index;
    definitions.push(actorMonster({ profile, id: actorId, ai: ai.get(id), skills: scenario.skills,
      position: startSlot + index, coefficient: source.coefficient }));
  });
}

function normalizeVitals(model, definition) {
  if (definition.kind !== 'monster') {
    // Thú cưng nhập từ bản gốc có giới hạn đã lưu, giống bộ đọc thú cưng trên bản đồ.
    if (definition.recordedVitals) {
      const get = model.get;
      model.get = function (key) {
        if (key === M.HPMAX) return definition.recordedVitals.hpMax;
        if (key === M.MPMAX) return definition.recordedVitals.mpMax;
        return get.call(this, key);
      };
    }
    const hpMax = model.get(M.HPMAX);
    const mpMax = model.get(M.MPMAX);
    if (!Number.isSafeInteger(hpMax) || !Number.isSafeInteger(mpMax) || hpMax <= 0 || mpMax < 0) throw new Error('Không đọc được sinh lực gốc.');
    Object.defineProperties(model, {
      hpMax: { get() { return this.get(M.HPMAX); } },
      mpMax: { get() { return this.get(M.MPMAX); } },
    });
  }
  model.hp = Number.isSafeInteger(definition.hp) ? limit(definition.hp, 0, model.hpMax) : model.hpMax;
  model.mp = Number.isSafeInteger(definition.mp) ? limit(definition.mp, 0, model.mpMax) : model.mpMax;
}

function restoreModel(definition) {
  const isMonster = definition.kind === 'monster';
  let model = isMonster ? new Monster() : definition.kind === 'pet' ? new Pet(definition.ownerId) : new Player();
  model.setName(definition.name);
  model.setId(definition.id);
  model.position = definition.position;
  model.setIcon1(Long.fromString(definition.icon1));
  model.setIcon2(Long.fromString(definition.icon2));
  model.setIcon3(Long.fromString(definition.icon3));
  Object.assign(model, definition.stats);
  if (definition.bornStatus) model.bornStatus = Long.fromString(definition.bornStatus);
  if (isMonster) {
    model.hpMax = definition.hpMax;
    model.mpMax = definition.mpMax;
    if (definition.ai) {
      const reviveAiSkill = skill => skill ? reviveSkill(skill) : null;
      const ai = Object.assign(new MonsterAI(), definition.ai);
      ai.skill1 = ai.skill1.map(reviveAiSkill);
      ai.skill2 = ai.skill2.map(reviveAiSkill);
      model.setAI(ai);
    }
    if (definition.coefficient) model = model.getClone(definition.coefficient);
    model.position = definition.position;
    model.id = definition.id;
  } else {
    model.job = definition.job;
    model.race = definition.race;
    model.sex = definition.sex;
    if (definition.kind === 'pet') {
      model.modelForPet = definition.modelForPet;
      model.iconpet1 = definition.iconPet;
    }
    if (!model.bag) model.bag = new Bag(model);
    Item.isUpgradeItemOpen = true;
    for (const row of definition.equipment ?? []) {
      model.bag.store[row.slotPos] = Object.assign(new Item(), row);
    }
    if (definition.kind === 'role') {
      model.vipLevel = definition.vipLevel ?? 0;
      model.onlineVipExpiresAt = definition.vipExpiresAt ?? null;
      model.bag.bagEnd = Tool.MAX_VALUE_byte;
      for (const row of definition.consumables ?? []) model.bag.store[row.slotPos] = Object.assign(new Item(), row);
    }
    const petSettings = definition.kind==='pet' ? {skills:definition.skills,autoSkills:definition.auto,initiativeSkill:definition.initiative} : null;
    if(petSettings)normalizePetSkillLimits(petSettings);
    model.skillList = (petSettings?.skills??definition.skills).map(reviveSkill);
    model.itemSetData = definition.itemSetData;
    if (definition.featurePowers?.length) {
      const powers = new Map(definition.featurePowers);
      model.getPower = id => powers.get(id) ?? 0;
    }
    if (definition.formation) {
      const powers = new Map(definition.formation);
      model.formationSkill = { getPowerValue: id => powers.get(id) ?? 0 };
    }
    if (definition.candy) {
      // Dùng đồng hồ lượt đã ghi để việc phát lại cũng hết hiệu lực đúng lúc.
      const { power, expiresAt } = definition.candy;
      const getSkillPower = model.getSkillPowerValue;
      model.getSkillPowerValue = function (type, id) {
        const bonus = type === config.SKILL_TYPE_PASSIVE && id === power && timer.serverTime < expiresAt ? 250 : 0;
        return getSkillPower.call(this, type, id) + bonus;
      };
    }
    model.autoSkillID = petSettings?.autoSkills??definition.auto;
    model.autoSkillID_Initiative = petSettings?.initiativeSkill??definition.initiative;
    if (definition.title) {
      [model.titlePower1, model.titlePowerValue1, model.titlePower2, model.titlePowerValue2] = definition.title;
    }
    model.titleStatPowers=definition.titlePowers??titleStatRows({power1:model.titlePower1,value1:model.titlePowerValue1,power2:model.titlePower2,value2:model.titlePowerValue2});
  }
  return model;
}

function createBattle(state, now) {
  timer.serverTime = now;
  Tool.random = new Random(state.seed);
  const players = new Array(BattleRules.MAX_POS).fill(null);
  world.actors = new Map();
  for (const definition of state.definitions) {
    const model = restoreModel(definition);
    players[definition.position] = model;
    world.actors.set(definition.id, model);
  }
  for (const definition of state.definitions) {
    if (definition.kind === 'pet') {
      const owner = world.actors.get(definition.ownerId);
      const pet = players[definition.position];
      owner.pet = pet;
      pet.ownerVo = owner;
    }
  }
  for (const definition of state.definitions) normalizeVitals(players[definition.position], definition);
  return new Battle(state.seed, players, state.battleType, null);
}

function reverseArray(index) {
  return index < BattleRules.LEFT_MAX_POS ? 0 : 1;
}

function useItemPlan(battle, actor, target, raw) {
  if (actor.getType() !== Model.TYPE_PLAYER || raw.length !== 3 || !target ||
      raw[2] < Bag.BAG_START || raw[2] > Tool.MAX_VALUE_byte) return null;
  const item = actor.bag?.getBagItemBySlotPos(raw[2]);
  if (!item || item.quantity < 1 || item.isExpired() || !Item.isValidEquipRequire(actor, item, null) ||
      !actor.bag.getCanUseItemList(Item.CAN_USE_BATTLE).includes(item) ||
      !battle.getSelectArea(actor.position, target.position, item.area)) return null;
  return item;
}

function validMove(battle, actor, target, raw) {
  if (!actor || !Array.isArray(raw) || raw.some(value => !Number.isInteger(value) || value < 0 || value > 255)) return false;
  const [code, position, high, low] = raw;
  if (code === BattleRules.PLAN_NONE || code === BattleRules.PLAN_ESCAPE) return raw.length === 1;
  if (code === BattleRules.PLAN_ATTACK) return raw.length === 2 && target &&
    reverseArray(actor.position) !== reverseArray(position);
  if (code === BattleRules.PLAN_USE_ITEM) return !!useItemPlan(battle, actor, target, raw);
  if (code !== BattleRules.PLAN_USE_SKILL || raw.length !== 4 || position >= BattleRules.MAX_POS) return false;
  const skill = actor.getSkillByID((high << 8) | low);
  if (!skill || skill.type !== config.SKILL_TYPE_ACTIVE) return false;
  const choice = config.getSearchTypeByArea(skill.area);
  const same = reverseArray(actor.position) === reverseArray(position);
  if (choice === config.SKILL_AREA_SEARCH_FRIEND && !same || choice === config.SKILL_AREA_SEARCH_ENEMY && same) return false;
  if (choice === config.SKILL_AREA_SEARCH_MY_SELF && position !== actor.position) return false;
  if (choice === config.SKILL_AREA_SEARCH_MY_OWNER && position !== BattleUtils.getPetOwnerPos(actor)) return false;
  return true;
}
function applyPlans(battle, state, plans) {
  battle.clearAllPlan();
  const requestedItems = [];
  const plannedPositions = new Set();
  for (const plan of plans) {
    if (plannedPositions.has(plan.position)) continue;
    const actor = battle.getPlayerByPos(plan.position);
    const target = battle.getPlayerByPos(plan.raw?.[1]);
    if (!validMove(battle, actor, target, plan.raw)) continue;
    plannedPositions.add(plan.position);
    if (plan.raw[0] === BattleRules.PLAN_USE_ITEM) {
      const item = actor.bag.getBagItemBySlotPos(plan.raw[2]);
      requestedItems.push({ actor, item, before: item.quantity });
    }
    battle.setPlan(plan.position, new ByteArray(plan.raw));
  }
  // Trợ chiến bỏ trống lệnh dùng kỹ năng chủ động đã cài, như trận cục bộ.
  for (const definition of state.definitions) {
    if (!definition.legion || plannedPositions.has(definition.position)) continue;
    const actor = battle.getPlayerByPos(definition.position);
    if (!actor || actor.hp <= 0 || actor.isBattleStatus(Player.BSTATUS_ESCAPE)) continue;
    const skill = actor.getSkillByID(actor.autoSkillID_Initiative);
    const canCast = skill?.type === config.SKILL_TYPE_ACTIVE && Skill.isCanUse(actor, skill, null);
    const target = battle.searchAICursor(actor, canCast ? skill.area : config.SKILL_AREA_ENEMY_SINGLE);
    const raw = canCast
      ? [BattleRules.PLAN_USE_SKILL, target, skill.id >> 8, skill.id & 255]
      : [BattleRules.PLAN_ATTACK, target];
    if (validMove(battle, actor, battle.getPlayerByPos(target), raw)) {
      battle.setPlan(actor.position, new ByteArray(raw));
    }
  }
  battle.logicRound();
  // Chỉ ghi khi doUseItem gốc thực sự trừ sau thứ tự lượt, trạng thái và hiệu ứng.
  return requestedItems.filter(({ item, before }) => item.quantity < before).map(({ actor, item, before }) => ({
    controllerId: state.definitions.find(def => def.position === actor.position).controllerId,
    roleId:state.definitions.find(def=>def.position===actor.position).roleId,position: actor.position, itemId: item.id, slot: item.slotPos, identity: item.identity, quantity: before - item.quantity,
  }));
}
function snapshot(battle, state) {
  return state.definitions.map(def => {
    const actor = battle.getPlayerByPos(def.position);
    return {
      id: def.id, roleId:def.roleId,petUid:def.petUid,controllerId: def.controllerId ?? null, modelType: actor.getType(), position: def.position,
      name: def.name, hp: actor.hp, maxHp: actor.hpMax, mp: actor.mp, maxMp: actor.mpMax,
      icon1: def.icon1, icon2: def.icon2, icon3: def.icon3, iconPet: def.iconPet ?? 0,
      statusBits: longString(actor.bStatus), battleIntValue: actor.intValue1 | 0, keepoutAttackTime: actor.keepout_atk_time | 0,
      bornStatus: longString(actor.bornStatus), message: actor.message ?? '',
      ...(def.formationData ? { formation: def.formationData } : {}),
      retired: actor.isBattleStatus(Player.BSTATUS_ESCAPE),
    };
  });
}

function checkedState(definitions) {
  const positions = new Set();
  for (const def of definitions) {
    if (!Number.isInteger(def.position) || def.position < 0 || def.position >= BattleRules.MAX_POS ||
        positions.has(def.position)) throw new Error('Đội hình chiến đấu gốc không hợp lệ.');
    positions.add(def.position);
  }
}

function seedFrom(seed) {
  if (!Number.isSafeInteger(seed) || seed < 1) throw new Error('Thiếu hạt giống trận đấu.');
  return seed;
}

// Dùng cùng dữ liệu gốc và các gói lệnh đã lưu để tái dựng trạng thái theo đúng thứ tự.
export async function prepareBattle({ actors, scenario, seed, mode, env, now = Date.now() }) {
  const roleSpecs = actors.filter(spec => spec.kind === 'role');
  const [catalog, features, formationRows] = await Promise.all([
    loadRoleCatalog(env, roleSpecs.map(spec => spec.role)),
    roleSpecs.some(spec => spec.role.characterFeatures) ? loadBattleFeatures(env) : null,
    roleSpecs.some(spec => spec.role.activeFormation) ? readPackedGameJson(env, '/data/role-formations.json') : [],
  ]);
  // Đội trưởng đứng đầu mỗi bên. Cả đội dùng trận đã học và chọn của người này.
  const formations = new Map();
  for (const spec of roleSpecs) {
    const team = spec.team ?? reverseArray(spec.position);
    if (formations.has(team)) continue;
    const role = spec.role;
    const row = formationRows.find(entry => entry.skillId === role.activeFormation &&
      role.formations?.some(learned => learned.type === entry.type && learned.level === entry.level));
    formations.set(team, row);
  }
  const definitions = [];
  let index = 0;
  for (const spec of actors) {
    if (spec.kind === 'monster') {
      definitions.push(actorMonster(spec));
    } else {
      const owner = actorRole(spec, catalog, features, index, now);
      const formation = formations.get(spec.team ?? reverseArray(spec.position));
      if (formation) {
        owner.formation = formation.powers;
        owner.formationData = formation;
      }
      definitions.push(owner);
      const pet = actorPet(spec, owner, catalog, index, now);
      if (pet) {
        if (formation) pet.formationData = formation;
        definitions.push(pet);
      }
      index++;
    }
  }
  // Phó bản thường dùng 20 ô quái bên trái đúng dữ liệu trận gốc.
  if (scenario) addScenario(scenario, definitions, mode === 'dungeon' ? 0 : BattleRules.LEFT_MAX_POS);
  checkedState(definitions);
  const state = { seed: seedFrom(seed), startedAt: now, battleType: mode === 'pk' ? BattleRules.PK : BattleRules.REMOTE,
    definitions, history: [] };
  const battle = createBattle(state, now);
  return { state, actors: snapshot(battle, state), result: battle.result, round: 0,
    firstRoundMs: FIRST_ROUND_MS, roundMs: ROUND_DURATION_MS, maxRounds: ROUND_LIMIT };
}

function encodeControl(control) {
  const buffer = control.toBytes();
  return btoa(String.fromCharCode(...buffer.bytes));
}

function invalidPlan(message, code = 'invalid_plan') {
  return Object.assign(new Error(message), { code, status: 400 });
}

export function validatePlans({ state, plans, now = Date.now() }) {
  const { battle } = replay(state);
  advanceBattleTime(battle, state, now);
  for (const { position, raw } of plans) {
    const actor = battle.getPlayerByPos(position);
    const target = battle.getPlayerByPos(raw?.[1]);
    if (!validMove(battle, actor, target, raw)) {
      if (raw?.[0] === BattleRules.PLAN_USE_ITEM) throw invalidPlan('Vật phẩm hoặc mục tiêu sử dụng không hợp lệ.', 'invalid_battle_item');
      throw invalidPlan('Kỹ năng hoặc mục tiêu không hợp lệ.');
    }
    // Vũ khí không đổi trong trận: báo lỗi trước khi chấp nhận một lượt không thể dùng chiêu.
    if (raw[0] === BattleRules.PLAN_USE_SKILL && [Model.TYPE_PLAYER,Model.TYPE_LEGION].includes(actor.getType())) {
      const skill = actor.getSkillByID((raw[2] << 8) | raw[3]);
      if (!Skill.isValidSkillWeapon(actor.get(M.LEFT_WEAPON_TYPE),actor.get(M.RIGHT_WEAPON_TYPE),skill)) {
        throw invalidPlan(`${skill.name}: cần ${skillWeaponLabel(skill.skillWeapon)} còn độ bền để sử dụng.`, 'invalid_skill_weapon');
      }
    }
  }
}

function advanceBattleTime(battle, state, now) {
  const lastTime = timer.serverTime;
  timer.serverTime = now;
  for (const def of state.definitions) {
    if (!def.candy || def.candy.expiresAt <= lastTime || def.candy.expiresAt > now) continue;
    const actor = battle.getPlayerByPos(def.position);
    actor.hp = Math.min(actor.hp, actor.hpMax);
    actor.mp = Math.min(actor.mp, actor.mpMax);
  }
}

function replay(state) {
  const battle = createBattle(state, state.startedAt);
  let consumed = [];
  for (const { now, commands } of state.history) {
    if (battle.isBattleFinish()) throw new Error('Trận đấu đã kết thúc.');
    advanceBattleTime(battle, state, now);
    consumed = applyPlans(battle, state, commands);
  }
  return { battle, consumed };
}

export function resolveRound({ fight, state = fight?.state, plans, round, now = Date.now() }) {
  if (!state?.definitions?.length || state.history.length >= ROUND_LIMIT ||
      round !== undefined && round !== state.history.length + 1) {
    throw new Error('Lượt đấu không còn hợp lệ.');
  }
  const commands = plans.map(plan => ({ position: plan.position, raw: [...plan.raw] }));
  const history = [...state.history, { now, commands }];
  const current = { ...state, history };
  const { battle, consumed } = replay(current);
  const actors = snapshot(battle, state);
  const result = battle.result;
  const controls = battle.resultControlList.map(encodeControl);
  return { fight: { state: current, actors }, state: current, result, round: battle.round, controls, actors, consumed };
}

// Bảng xếp hạng dùng đúng bộ tính thuộc tính của chiến đấu, không đọc publicPanel.
export async function calculateRankingStats(env, roles, now = Date.now()) {
  const [catalog, features, formations] = await Promise.all([
    loadRoleCatalog(env, roles), roles.some(r => r.characterFeatures) ? loadBattleFeatures(env) : null,
    roles.some(r => r.activeFormation) ? readPackedGameJson(env, '/data/role-formations.json') : [],
  ]);
  const previousTime = timer.serverTime;
  timer.serverTime = now;
  try {
    return roles.map((role, i) => {
      const definition = actorRole({kind:'role',role,position:0}, catalog, features, i, now);
      const formation = formations.find(row => row.skillId === role.activeFormation &&
        role.formations?.some(f => f.type === row.type && f.level === row.level));
      if (formation) definition.formation = formation.powers;
      const model = restoreModel(definition);
      const value = key => {
        const n = model.get(M[key]);
        if (!Number.isFinite(n)) throw Error('Thuộc tính xếp hạng không hợp lệ: ' + key);
        return Math.max(0, Math.min(2147483647, Math.trunc(n)));
      };
      const stats = Object.fromEntries(RANKING_STAT_KEYS.map(key => [key, value(key)]));
      const levels = definition.skills.filter(s => s.type === 2 || s.type === 3).reduce((n,s) => n+s.level,0);
      return {vip:definition.vipLevel,pierce:value('ATK_AGI'),slash:value('ATK_STR'),hp:value('HPMAX'),magic:value('ATK_MAGIC'),
        combat:scoreCombatStats(stats,levels).total,
        challenge:Math.max(0,Math.trunc(Number(role.Pkwincount)||0)),losses:Math.max(0,Math.trunc(Number(role.Pklosecount)||0))};
    });
  } finally { timer.serverTime = previousTime; }
}
const RANKING_STAT_KEYS = ["HPMAX", "MPMAX", "ATK_STR_NEARBY", "ATK_STR_RANGE", "ATK_AGI_NEARBY", "ATK_AGI_RANGE", "ATK_MAGIC", "ATK_MIN", "ATK_MAX", "ATK_TIME", "DEF_STR_NEARBY", "DEF_STR_RANGE", "DEF_AGI_NEARBY", "DEF_AGI_RANGE", "DEF_MAGIC", "DEF_FIELD", "HIT_RATE", "HIT_MAGIC", "DODGE", "CRITICAL", "BLOCK", "INSIGHT", "WIL", "SPEED", "BRK_ARMOR", "MAGIC_PENETRATION", "TOUGH", "IGNORE_BACK", "IGNORE_MAGIC_BACK", "IGNORE_BLOCK", "IGNORE_INSIGHT", "IGNORE_WIL", "IGNORE_TOUCH", "FORCE_HIT", "LIFE_ABSORPTION", "MANA_ABSORPTION", "HEAL_RECOVERY", "MANA_RECOVERY"];
