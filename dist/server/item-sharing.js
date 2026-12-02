import { normalizePetSkillLimits } from './pet-skill-policy.js';
import { cleanWeaponAdvancement } from './weapon-advancement.js';
import { loadRoleCatalog } from './catalog.mjs';
import { retiredItem } from './retired-items.js';
import { forbiddenPetBook } from './pet-book-policy.js';

export const roleIn = (save, id) => save.characters?.find(role => role.id === id);
export async function savedCharacter(db, userId, roleId) {
  const row = await db.prepare('SELECT revision, save_json FROM game_saves WHERE user_id = ?').bind(userId).first();
  const save = row && JSON.parse(row.save_json), role = save && roleIn(save, roleId);
  if (!role) throw Error('Không tìm thấy nhân vật.');
  return { ...row, save, role };
}
export async function itemIdentity(item) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(item)));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}
export function selectedItem(role, selection) {
  const matches = role.inventory?.filter(item => item.slot === selection.slot);
  const item = matches?.length === 1 ? matches[0] : null;
  if (!Number.isInteger(selection.slot) || selection.slot < 30 || selection.slot >= 30 + Math.min(300, role.bagLimit || 24) ||
      !item || item.itemId !== selection.id || retiredItem(item.itemId) || forbiddenPetBook(item) || !Number.isSafeInteger(item.quantity??1) || (item.quantity??1)<1 ||
      !Number.isInteger(selection.quantity) || selection.quantity < 1 || selection.quantity > 255 || selection.quantity > (item.quantity ?? 1)) {
    throw Error('Vật phẩm hoặc số lượng trong túi đã thay đổi.');
  }
  return item;
}
// Chỉ chuyển bản vật phẩm đã lưu, giữ nguyên sao, khảm, kỹ năng và thuộc tính.
export async function mailSelections(env, role, rows) {
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 3 || new Set(rows.map(row => row.slot)).size !== rows.length) {
    throw Error('Chỉ gửi tối đa ba ô vật phẩm khác nhau trong một thư.');
  }
  const catalog = await loadRoleCatalog(env, [{ inventory: rows.map(row => ({...selectedItem(role,row),pet:undefined})) }]);
  const attachments = [];
  for (const row of rows) {
    const item = selectedItem(role, row), template = catalog.item(item.itemId);
    if ((!template && !(item.itemId===24 && item.pet)) || item.bound || item.pet?.bound || template?.autoBinding || item.pet?.equipment?.length || template?.type === 5 ||
        item.locked || item.stallLocked || item.shopLocked || item.selling || item.mailLocked ||
        [40203,40211,40212,40236].includes(item.itemId) ||
        role.nativeStall?.rows?.some(entry => entry.slot === item.slot || entry.sourceSlot === item.slot)) {
      throw Error('Vật phẩm bị khóa, pet còn trang bị hoặc vật phẩm nhiệm vụ không thể gửi qua thư.');
    }
    if (await itemIdentity(item) !== row.fingerprint) throw Error('Vật phẩm đã thay đổi. Hãy chọn lại trước khi gửi.');
    attachments.push({ ...structuredClone(item), quantity: row.quantity });
  }
  for (const row of rows) {
    const item = role.inventory.find(item => item.slot === row.slot), quantity = (item.quantity ?? 1) - row.quantity;
    if (quantity) item.quantity = quantity;
    else role.inventory.splice(role.inventory.indexOf(item), 1);
  }
  return attachments;
}
export function receiveItems(role, attachments) {
  const occupied = new Set(role.inventory.map(item => item.slot)), added = [];
  const size = Math.min(300, role.bagLimit || 24);
  for (const original of attachments) {
    if (retiredItem(original.itemId) || forbiddenPetBook(original)) continue;
    let slot = 30;
    while (occupied.has(slot) && slot < 30 + size) slot++;
    if (slot >= 30 + size) throw Error('Túi đồ không đủ ô trống để nhận thư.');
    if(original.pet?.uid && role.inventory.some(item=>item.pet?.uid===original.pet.uid))throw Error('Túi đồ đã có thú cưng mang cùng mã.');
    const item = { ...structuredClone(original), slot };
    cleanWeaponAdvancement(item);
    normalizePetSkillLimits(item.pet);
    occupied.add(slot); role.inventory.push(item); added.push(item);
  }
  return added;
}
export function inventoryReceipt(db, owner, revision, roleId, before, after) {
  return db.prepare(`INSERT INTO game_inventory_receipts (user_id, revision, role_id, items_json)
    SELECT ?, ?, ?, ? WHERE changes() = 1`).bind(owner, revision, roleId,
      JSON.stringify({items:[],progress:[{path:['inventory'],before,after}]}));
}
