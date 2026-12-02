import { forbiddenPetBook } from './pet-book-policy.js';

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key,stable(value[key])]));
}
function identity(pet) { return JSON.stringify(stable(pet)); }
export function roleItemCollections(role) {
  const lists = [role?.inventory,role?.nativePersonalStorage?.items,role?.nativeVipStorage?.items,
    role?.nativeHighVipStorage?.items,role?.pendingLoot,role?.nativeStall?.rows];
  if (Array.isArray(role?.mobileWarehouses)) lists.push(...role.mobileWarehouses);
  return lists.filter(Array.isArray);
}
export async function recalledPetFilter(db, items) {
  const pets = items.flatMap(item => item?.pet && typeof item.pet === 'object' ? [item.pet] : []);
  const ids = [...new Set(pets.filter(p=>p.uid!=null).map(p=>String(p.uid)))];
  const recalled = new Set();
  for (let at=0;at<ids.length;at+=50) {
    const batch=ids.slice(at,at+50);
    const {results}=await db.prepare(`SELECT DISTINCT pet_uid FROM game_recalled_pets WHERE pet_uid IN (${batch.map(()=>'?').join(',')})`).bind(...batch).all();
    for(const row of results)recalled.add(row.pet_uid);
  }
  const legacy = new Set();
  if(pets.some(p=>p.uid==null)) {
    const {results}=await db.prepare('SELECT pet_json FROM game_recalled_pets WHERE pet_uid IS NULL').all();
    for(const row of results)legacy.add(identity(JSON.parse(row.pet_json)));
  }
  return item => forbiddenPetBook(item) || !!item?.pet &&
    (item.pet.uid!=null ? recalled.has(String(item.pet.uid)) : legacy.has(identity(item.pet)));
}
// Chỉ thu hồi các cá thể đã được ghi nhận; pet mới nhận sau bảo trì vẫn sử dụng được.
export async function removeRecalledPets(db, save) {
  const roles=[...(save?.characters??[]),...(save?.deletedCharacters??[])];
  const lists=roles.flatMap(role=>roleItemCollections(role));
  if(!lists.some(list=>list.some(item=>item?.pet)))return false;
  const blocked=await recalledPetFilter(db,lists.flat());let changed=false;
  for(const list of lists)for(let i=list.length-1;i>=0;i--)if(blocked(list[i])){list.splice(i,1);changed=true;}
  return changed;
}
