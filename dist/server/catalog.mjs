import { stripWeaponAdvancement } from './weapon-advancement.js';
import { openPackedGameAsset, readPackedGameJson } from './packed-game-data.js';
import { supplementalEquipment } from './supplemental-equipment.js';

const data = name => '/data/' + name + '.json';
const validId = value => Number.isSafeInteger(value) && value > 0;

// Chỉ mục tra tệp từ các mã vật phẩm đang có trong danh mục web.
const supplementalItems = {
  'dungeon-box-rewards-v1': [9450155],
  'weathering-fashion-art-v1': [40230, 40231, 40232, 40233],
  'flame-heart-v1': [26720, 26721, 26722, 26723, 26724, 26725, 26726],
  'magic-attack-fashion-v1': [15599], 'creation-cloak-v1': [13610], 'creation-gloves-v1': [12260],
  'chaotic-hammer-v1': [26011], 'skull-hammer-v1': [26010], 'black-gold-knight-fashion-v1': [15602],
  'cold-stone-ring-v1': [11670], 'sea-oath-ring-v1': [11660], 'ghost-carpet-mount-v1': [31190],
  'halloween-fashion-v1': [15605], 'fortune-god-fashion-v1': [15603],
  'laba-strong-11661-v1': [11661], 'laba-strong-11662-v1': [11662],
  'meteor-gauntlets-v1': [12261], 'mj-amulet-v1': [14850], 'mj-necklace-v1': [14310],
  'poem-fashion-v1': [15604], 'reincarnation-book-v1': [21590], 'shadow-gauntlets-v1': [12262],
  'summer-ripple-fashion-v1': [15601], 'sunny-playmate-fashion-v1': [15600],
  'two-native-heads-v1': [912262, 912263], 'wind-thunder-necklace-v1': [11671],
};

// Chỉ giải mã các dòng trong mảng cần tra. Không giữ các bộ dữ liệu lớn đã phân tích trong Worker.
function scanArrays(text, schema) {
  let cursor = 0;
  function space() {
    while (cursor < text.length && text.charCodeAt(cursor) <= 32) cursor++;
  }
  function anticipate(character) {
    space();
    if (text[cursor] === character) {
      cursor++;
      return true;
    }
    return false;
  }
  function expect(character) {
    if (!anticipate(character)) throw new Error('Cấu trúc danh mục chiến đấu không hợp lệ.');
  }
  function readValue(capture) {
    space();
    const start = cursor;
    let depth = 0, quoted = false;
    do {
      const character = text[cursor++];
      if (quoted) {
        if (character === '\\') cursor++;
        else if (character === '"') quoted = false;
      } else if (character === '"') quoted = true;
      else if (character === '{' || character === '[') depth++;
      else if (character === '}' || character === ']') depth--;
    } while (cursor < text.length && (quoted || depth > 0 || !/^[\s,}\]]$/.test(text[cursor])));
    if (quoted || depth !== 0) throw new Error('Danh mục chiến đấu bị thiếu dữ liệu.');
    if (capture) return JSON.parse(text.slice(start, cursor));
  }
  function walk(selectors) {
    if (typeof selectors === 'function') {
      expect('[');
      while (!anticipate(']')) {
        selectors(readValue(true));
        if (!anticipate(',')) { expect(']'); break; }
      }
      return;
    }
    const remaining = new Set(Object.keys(selectors));
    expect('{');
    while (!anticipate('}')) {
      space();
      if (text[cursor] !== '"') throw new Error('Khóa danh mục chiến đấu không hợp lệ.');
      // Tên khóa kết thúc trước dấu hai chấm. Tách bằng bộ đọc chuỗi vì nội dung có thể chứa ký tự thoát.
      const start = cursor++;
      let character;
      do {
        character = text[cursor++];
        if (character === '\\') cursor++;
      } while (character !== '"' && cursor < text.length);
      const key = JSON.parse(text.slice(start, cursor));
      expect(':');
      if (remaining.delete(key)) {
        walk(selectors[key]);
        if (!remaining.size) {
          // Với mục lồng như content.* vẫn phải di chuyển tới dấu đóng của object cha.
          while (anticipate(',')) {
            space();
            const skipKeyStart = cursor++;
            if (text[skipKeyStart] !== '"') throw new Error('Khóa danh mục chiến đấu không hợp lệ.');
            do {
              character = text[cursor++];
              if (character === '\\') cursor++;
            } while (character !== '"' && cursor < text.length);
            expect(':');
            readValue(false);
          }
          expect('}');
          return;
        }
      } else readValue(false);
      if (!anticipate(',')) { expect('}'); break; }
    }
  }
  walk(schema);
}

async function select(env, file, schema) {
  let text = await new Response(await openPackedGameAsset(env, data(file))).text();
  try { scanArrays(text, schema); }
  finally { text = null; }
}

function addKnownId(target, id) {
  if (validId(id)) target.add(id);
}

function addEquipment(itemIds, record) {
  addKnownId(itemIds, record.itemId);
  addKnownId(itemIds, record.gemId);
  for (const gem of record.gems ?? []) {
    addKnownId(itemIds, gem.itemId);
    if (gem.itemId >= 894100 && gem.itemId <= 894104) itemIds.add(390 + gem.itemId - 894100);
  }
}

function addNativeSkill(skillIds, skill) {
  addKnownId(skillIds, typeof skill === 'object' && skill !== null ? skill.id : skill);
}

function sourceSkills(row) {
  return [row.skill, ...(row.combinUpSkillList || [])].filter(Boolean);
}

function requiredAssets(roles) {
  const requirements = { itemIds: new Set(), skillIds: new Set(), petIds: new Set(), petKeys: new Set(),
    titleIds: new Set(), identificationIds: new Set(), enchantmentIds: new Set(), hasEquippedPet: false, needPetGearLevels: false, hasSeals: false, hasGrants: false, hasCombinations: false };
  const { itemIds, skillIds, petIds, petKeys, titleIds, identificationIds, enchantmentIds } = requirements;
  function inspectEquipment(record, pet) {
    addEquipment(itemIds, record);
    if (!pet && (record.slot < 0 || record.slot >= 30)) return;
    if (!pet && (record.slot === 3 || record.slot === 15)) addKnownId(itemIds, record.illusionItemId);
    if (record.affixes || record.synthesisAffixes || record.upgradeAffixes) addKnownId(identificationIds, record.itemId);
    addKnownId(enchantmentIds, record.enchantment?.itemId);
    requirements.needPetGearLevels ||= pet;
    requirements.hasSeals ||= !!record.spiritSeals;
    requirements.hasGrants ||= (record.gems ?? []).some(row => !!row.grant);
    requirements.hasCombinations ||= !!record.combinedSkill;
  }
  for (const role of roles) {
    addKnownId(titleIds, role.activeTitleId ?? role.activeTitle ?? role.selectedTitleId ?? role.titleId);
    for (const id of Object.keys(role.skills ?? {})) addKnownId(skillIds, Number(id));
    for (const record of role.inventory ?? []) {
      if (record.pet) {
        if (record.slot !== 1) continue;
        const pet = record.pet;
        requirements.hasEquippedPet = true;
        addKnownId(petIds, pet.templateId || pet.model);
        if (typeof pet.catalogKey === 'string' && pet.catalogKey.length <= 128) petKeys.add(pet.catalogKey);
        for (const skill of [...(pet.skills ?? []), ...(pet.innateSkillList ?? [])]) {
          addNativeSkill(skillIds, skill);
          requirements.needPetGearLevels ||= skill?.addLevel > 0;
        }
        for (const gear of pet.equipment ?? []) inspectEquipment(gear, true);
      } else if (record.slot >= 0) inspectEquipment(record, false);
    }
  }
  return requirements;
}

function normalizedTitle(title) {
  if (!Array.isArray(title.powers)) return title;
  const [[power1 = 0, value1 = 0] = [], [power2 = 0, value2 = 0] = []] = title.powers;
  return { ...title, power1, value1, power2, value2 };
}

export async function loadRoleCatalog(env, roles) {
  const required = requiredAssets(roles);
  const { itemIds, skillIds, petIds, petKeys, titleIds, identificationIds, enchantmentIds } = required;
  const items = new Map(), pets = new Map(), profiles = new Map(), titles = new Map(), sets = new Map(), levels = new Map();
  const identification = new Map(), addonLayouts = new Map(), enchantments = new Map(), equipmentPetSkills = new Map();
  const specificGearSkills=new Set();
  const petLocale = required.hasEquippedPet
    ? await readPackedGameJson(env, data('pet-localization-vi')).catch(() => null)
    : null;
  const translatePetField = (mapping, value) =>
    typeof value === 'string' && mapping && Object.hasOwn(mapping, value) ? mapping[value] : value;

  function putItem(row) {
    if (row && itemIds.has(row.id) && !items.has(row.id)) {
      items.set(row.id, row);
      for (const skill of sourceSkills(row)) addNativeSkill(skillIds, skill);
    }
  }
  function putIdentification(row) {
    if (row && identificationIds.has(row.itemId) && !identification.has(row.itemId)) identification.set(row.itemId, row.slots);
  }
  function putPet(row) {
    const profile = row.baseline ?? row;
    const id = profile.templateId ?? row.id ?? profile.model;
    const byKey = petKeys.has(row.key);
    if (!petIds.has(id) && !byKey) return;
    if (!pets.has(id)) pets.set(id, profile);
    if (byKey) profiles.set(row.key, profile);
    for (const skill of profile.skills ?? []) addNativeSkill(skillIds, skill);
  }
  function putTitle(row) {
    if (titleIds.has(row.id) && !titles.has(row.id)) titles.set(row.id, normalizedTitle(row));
  }
  function putSkill(row, defaultId = row.id, priority = 0) {
    if (!skillIds.has(defaultId) || !validId(row.level)) return;
    let known = levels.get(defaultId);
    if (!known) { known = new Map(); levels.set(defaultId, known); }
    const existing = known.get(row.level);
    if (!existing || existing.priority < priority) {
      const record = row.id === defaultId ? row : { ...row, id: defaultId };
      known.set(row.level, { record, priority });
    }
  }
  function putSkillGroup(row, priority) {
    if (!skillIds.has(row.id)) return;
    if (Array.isArray(row.levels)) {
      for (const entry of row.levels) putSkill(entry, row.id, priority);
    } else putSkill(row, row.id, priority);
  }

  const webWeapons = [...itemIds].some(id => (id >= 9300002 && id < 9300030) || (id >= 9408100 && id <= 9408121)) ||
    [...skillIds].some(id => id >= 8110 && id <= 8124);
  const webCosmetics = [...itemIds].some(id => id === 15133 || (id >= 9300030 && id <= 9300127));
  const addons = Object.entries(supplementalItems).filter(([, ids]) => ids.some(id => itemIds.has(id))).map(([name]) => name);
  if (webWeapons) addons.push('site47-purple-weapons');
  if (webCosmetics) addons.push('site47-mounts-fashion');
  const sources = await Promise.all(addons.map(name => readPackedGameJson(env, data(name))));
  const expanded = supplementalEquipment.filter(entry => itemIds.has(entry.item.id));
  if (expanded.length) sources.push({ entries: expanded });
  for (const addon of sources) {
    if(addon.directory)for(const entry of addon.entries??[])specificGearSkills.add(entry.item.id);
    putItem(addon.item);
    if (addon.layout && addon.item?.id) addonLayouts.set(addon.item.id, addon.layout);
    putIdentification(addon.identification);
    for (const entry of addon.entries ?? []) {
      putItem(entry.item);
      putIdentification(entry.identification);
      if (entry.layout && entry.item?.id) addonLayouts.set(entry.item.id, entry.layout);
    }
    for (const row of addon.skills ?? []) putSkillGroup(row, 5);
    for (const row of addon.skillLevels ?? []) putSkillGroup(row, 5);
  }

  if (items.size < itemIds.size || identification.size < identificationIds.size) {
    const schema = { items: putItem, legacyWhiteEquipment: putItem };
    if (identificationIds.size) schema.identification = putIdentification;
    await select(env, 'official-v305', schema);
    if (items.size < itemIds.size) {
      await select(env, 'recorded-expansion-startup', { items: putItem });
    }
    if ([...itemIds].some(id => id >= 800000 && id <= 800016 && !items.has(id))) {
      const restored = await readPackedGameJson(env, data('restored-v03'));
      for (const item of restored.equipment ?? []) putItem(item);
    }
  }
  if (titleIds.size) {
    const custom = await readPackedGameJson(env, data('custom-titles'));
    for (const title of custom.titles) putTitle(title);
  }
  if (pets.size < petIds.size || titles.size < titleIds.size || items.size < itemIds.size) {
    await select(env, 'recorded-startup', { content: {
      pets: putPet, titles: putTitle, gems: putItem, petEquipment: putItem, legacyWhitePetEquipment: putItem,
    } });
  }
  // Mẫu rương, cuộn và trứng pet tím được tạo phía game cũng phải tra được khi rơi.
  if (items.size < itemIds.size) {
    await select(env, 'purple-nonweapon-items-v84', { items: putItem });
  }

  const setIds = new Set([...items.values()].map(row => row.itemSet & 255).filter(Boolean));
  if (setIds.size) {
    const original = await readPackedGameJson(env, data('equipment-sets'));
    for (const row of original.sets) if (setIds.has(row.id)) sets.set(row.id, row);
    if (sets.size < setIds.size) {
      const dataSets = await Promise.all(['flame-heart-v1','cold-stone-ring-v1','sea-oath-ring-v1',
        'mj-amulet-v1','skull-hammer-v1','chaotic-hammer-v1'].map(name => readPackedGameJson(env, data(name))));
      for (const result of dataSets) if (setIds.has(result.set?.id)) sets.set(result.set.id, result.set);
    }
  }

  if (skillIds.size) {
    await select(env, 'career-skills', { skills: row => putSkillGroup(row, 4) });
    // Cùng danh mục cấp kỹ năng đã được bản game giải quyết từ các nguồn gốc.
    await select(env, 'battle-skill-definitions', { skills: row => putSkill(row,row.id,6) });
    const bonusIds = new Set([...items.values()].flatMap(row => sourceSkills(row).map(skill => skill.id)));
    if (bonusIds.size) {
      await select(env, 'equipment-skill-levels', { skills: row => {
        if (bonusIds.has(row.id)) putSkillGroup(row, 2);
      } });
    }
    await select(env, 'catalog-skills', row => putSkill(row, row.id, 1));
  }
  // Pet cũ có thể thiếu mã mẫu nhưng vẫn cần danh mục kỹ năng để mở trận.
  if (required.hasEquippedPet || required.needPetGearLevels) {
    await select(env, 'pet-catalog', {
      profiles: putPet, legacyWhiteProfiles: putPet, skills: row => putSkill(row, row.id, 3),
    });
    const missing = roles.some(role => role.inventory?.some(record => record.slot === 1 && record.pet &&
      [...(record.pet.skills ?? []), ...(record.pet.innateSkillList ?? [])].some(skill =>
        validId(skill?.id) && validId(skill?.level) && !levels.get(skill.id)?.has(skill.level))));
    if (missing) await select(env, 'recorded-pet-skills', row => putSkill(row, row.id, 1));
  }

  const [upgrades, manual, growth, seals, petGear, layouts] = await Promise.all([
    readPackedGameJson(env, data('equipment-upgrade-rules')),
    enchantmentIds.size || required.hasGrants ? readPackedGameJson(env, data('manual-item-grants')) : null,
    enchantmentIds.size ? readPackedGameJson(env, data('community-growth')) : null,
    required.hasSeals ? readPackedGameJson(env, data('spirit-seals')) : null,
    required.needPetGearLevels ? readPackedGameJson(env, data('pet-equipment-skills32')) : null,
    required.hasCombinations ? readPackedGameJson(env, data('item-affix-layouts')) : null,
  ]);
  for (const row of manual?.enchantments ?? []) {
    if (enchantmentIds.has(row.id) && row.power1 === 181) enchantments.set(row.id, row);
  }
  for (const row of growth?.enchantments ?? []) {
    if (!enchantmentIds.has(row.id)) continue;
    const [a, b] = row.attributes;
    enchantments.set(row.id, { name: row.name, power2: a.k, powerValue2: a.v, power3: b.k, powerValue3: b.v });
  }
  for (const row of petGear?.skills ?? []) {
    if (!equipmentPetSkills.has(row.id)) equipmentPetSkills.set(row.id, new Map());
    equipmentPetSkills.get(row.id).set(row.level, row);
  }
  const sealItems = new Map((seals?.items ?? []).map(row => [row.id, row]));

  function getId(id) { return typeof id === 'string' && /^\d+$/.test(id) ? Number(id) : id; }
  if([455,458].some(id=>skillIds.has(id))){
    const overrides=await readPackedGameJson(env,data('native-skill-level-overrides'));
    for(const row of overrides.skills)putSkillGroup(row,8);
  }
  function variants(id) {
    const known = levels.get(getId(id));
    return known ? [...known.values()].map(entry => entry.record).sort((a, b) => a.level - b.level) : [];
  }
  return {
    item: id => {
      const key = getId(id);
      const native = stripWeaponAdvancement(items.get(key));
      // Các đá +4 trên web dùng nguyên nhóm thuộc tính của đá +3 gốc.
      if (native || key < 894100 || key > 894104) return native;
      const base = items.get(390 + key - 894100);
      return base && { ...base, id: key, powerValue1: 4 };
    },
    pet: (id, key) => profiles.get(key) ?? pets.get(getId(id)),
    petName: name => translatePetField(petLocale?.names, name),
    petSkillName: name => translatePetField(petLocale?.skillText, name),
    identification: id => identification.get(id) ?? [],
    enchantment: id => enchantments.get(id),
    combination: (itemId, id, level) => (addonLayouts.get(itemId) ?? layouts?.items?.[itemId])
      ?.combinationSkill?.options?.some(row => row.id === id && row.level === level),
    grantedGem: id => manual?.gems?.[id],
    equipmentPetSkills: id => equipmentPetSkills.get(id),
    equipmentSkillPriority: id => specificGearSkills.has(id),
    seal: id => sealItems.get(id),
    sealPercent: side => seals?.basePercent[side],
    starRules: {
      ...upgrades.star,
      itemMax: {
        ...upgrades.star.itemMax,
        ...Object.fromEntries(expanded.filter(entry => entry.starMax !== undefined)
          .map(entry => [entry.item.id, entry.starMax])),
      },
    },
    set: id => sets.get(getId(id)),
    title: id => titles.get(getId(id)),
    skill: (id, level) => levels.get(getId(id))?.get(getId(level))?.record,
    skills: variants,
  };
}
