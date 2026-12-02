import { cleanWeaponAdvancement } from './weapon-advancement.js';
// Các vật phẩm đã thu hồi; Phi Cảnh đỏ, Lưu Thái đỏ và quạt đỏ không được nhận lại.
import { forbiddenPetBook, forbiddenPetBookId } from './pet-book-policy.js';
export const retiredItem = id => id === 40234 || id === 41000 || id === 9300003 || id === 9300004 || id === 9300016 || forbiddenPetBookId(id);

export function removeRetiredItems(save) {
  let changed = cleanWeaponAdvancement(save);
  function clean(items, key = 'itemId') {
    if (!Array.isArray(items)) return;
    for (let index = items.length - 1; index >= 0; index--) {
      const item = items[index];
      if (retiredItem(item?.[key]) || forbiddenPetBook(item)) {
        items.splice(index, 1);
        changed = true;
      } else if (item) {
        if (retiredItem(item.illusionItemId)) {
          delete item.illusionItemId;
          changed = true;
        }
        clean(item.pet?.equipment);
      }
    }
  }
  const roles = [save?.characters, save?.deletedCharacters].filter(Array.isArray).flat();
  for (const role of roles) {
    if (!role || typeof role !== 'object') continue;
    clean(role.inventory);
    clean(role.nativePersonalStorage?.items);
    clean(role.nativeVipStorage?.items);
    clean(role.nativeHighVipStorage?.items);
    if (Array.isArray(role.mobileWarehouses)) for (const page of role.mobileWarehouses) clean(page);
    clean(role.pendingLoot, 'id');
    clean(role.nativeStall?.rows);
  }
  return changed;
}

// Lọc cả thư tồn từ trước khi rút hai vật phẩm khỏi phần thưởng.
export function activeReward(row) {
  const reward = JSON.parse(row.reward_json);
  reward.items = reward.items.filter(([id]) => !retiredItem(id));
  reward.choices = reward.choices.filter(([id]) => !retiredItem(id));
  const choice = retiredItem(row.choice) || row.choice == null ? (reward.choices.length ? null : 0) : row.choice;
  return { reward, choice };
}
