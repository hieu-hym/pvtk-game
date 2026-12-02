// Nguồn quy tắc duy nhất; trình đóng gói chèn nguyên mã này vào bộ xử lý trang bị phía game.
export const MAIN_HAND = 8;
export const OFF_HAND = 10;
const TWO_HANDED_TYPES = new Set([14,16,18,19,20,23,36,38,39]);
// Loại 24 gồm cả khiên, dao găm, tụ tiễn và pháp cầu; phải phân biệt theo mã gốc.
const SHIELD_IDS = new Set([21506,21507,21508,21509,21518,21520,21521,21522,21523,21524,21525]);
const LEGACY_MAGIC_FOCUS_IDS = new Set([21502,21504]);
const ARMOUR_SLOTS = [[7],[5],[12],[13],[11],[4],[9],[6],[0],[2,16],[14],[15],[3]];

export function equipmentSlots(type) {
  if (!Number.isInteger(type)) return [];
  return ARMOUR_SLOTS[type] ?? ((type>=13&&type<=24||type>=34&&type<=39)?[MAIN_HAND,OFF_HAND]:[]);
}
export function weaponKind(id,type) {
  if (TWO_HANDED_TYPES.has(type)) return 'two_handed';
  if (SHIELD_IDS.has(id)) return 'shield';
  if (type===34 || LEGACY_MAGIC_FOCUS_IDS.has(id)) return 'magic_focus';
  return equipmentSlots(type).includes(MAIN_HAND)?'one_handed':'other';
}
export function weaponPairConflict(mainId,mainType,offId,offType) {
  if (mainId==null || offId==null) return false;
  const main=weaponKind(mainId,mainType),off=weaponKind(offId,offType);
  if (main==='two_handed'||off==='two_handed') return true;
  // Pháp khí dùng riêng; khiên là trang bị phụ, không phải vũ khí song thủ.
  if (main==='magic_focus'||off==='magic_focus') return true;
  if (main==='shield'||off==='shield') return main===off;
  return main==='one_handed'&&off==='one_handed'&&mainType!==offType;
}
