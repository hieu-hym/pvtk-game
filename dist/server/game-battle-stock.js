const roleFor = (save, id) => save.characters?.find(role => role.id === id);
const validAmount = value => Number.isSafeInteger(value) && value > 0;

export async function readInventoryReceipts(db, userId, after, upper) {
  const { results } = await db.prepare(`SELECT revision, role_id AS roleId, items_json FROM game_inventory_receipts
    WHERE user_id = ? AND revision > ? AND revision <= ? ORDER BY revision LIMIT 128`).bind(userId, after, upper).all();
  return results.map(({ revision, roleId, items_json }) => {
    const data = JSON.parse(items_json);
    return { revision, roleId, ...(Array.isArray(data) ? { items: data } : data) };
  });
}

// Áp dụng tác động đã thực thi, dựa theo đúng ô và loại vật phẩm trong bản lưu mới nhất.
export async function prepareBattleStock(db, participants, consumed, identify) {
  const grouped = new Map();
  for (const effect of consumed) {
    const owner = participants.find(person => person.id === effect.controllerId);
    if (!owner || !validAmount(effect.quantity) || !validAmount(effect.itemId) ||
        !Number.isInteger(effect.slot) || effect.slot < 0 || effect.slot > 127) throw Error('Giao dịch vật phẩm chiến đấu không hợp lệ.');
    if (!grouped.has(owner.id)) grouped.set(owner.id, { owner, events: [] });
    grouped.get(owner.id).events.push(effect);
  }

  const skippedPositions = new Set();
  const writes = await Promise.all(Array.from(grouped.values(), async ({ owner, events }) => {
    const row = await db.prepare('SELECT revision, save_json FROM game_saves WHERE user_id = ?').bind(owner.user_id).first();
    const save = row && JSON.parse(row.save_json);
    const debits=new Map();
    for(const effect of events){
      const roleId=effect.roleId??owner.role_id;
      if(roleId!==owner.role_id&&!(owner.legionRoleIds??[]).includes(roleId))throw Error('Vật phẩm không thuộc quân đoàn.');
      const role=save&&roleFor(save,roleId),sameSlot=role?.inventory.filter(item=>item.slot===effect.slot),item=sameSlot?.length===1?sameSlot[0]:null,before=item?.quantity??1;
      if(!item||item.itemId!==effect.itemId||!validAmount(before)||before<effect.quantity||(effect.identity!==undefined&&effect.identity!==identify?.(item))){skippedPositions.add(effect.position);continue;}
      const remaining=before-effect.quantity;if(remaining)item.quantity=remaining;else role.inventory.splice(role.inventory.indexOf(item),1);
      if(!debits.has(roleId))debits.set(roleId,new Map());const rows=debits.get(roleId),previous=rows.get(effect.slot);
      rows.set(effect.slot,{slot:effect.slot,itemId:effect.itemId,before:previous?.before??before,remaining});
    }
    if(!debits.size)return null;
    return {playerId:owner.id,userId:owner.user_id,roleId:owner.role_id,revision:row.revision,
      saveJson:JSON.stringify(save),items:[...(debits.get(owner.role_id)?.values()??[])],
      roles:[...debits].filter(([id])=>id!==owner.role_id).map(([roleId,items])=>({roleId,items:[...items.values()],progress:[]}))};
  }));
  return { writes: writes.filter(Boolean), skippedPositions };
}

// Ghi kết quả PK vào đúng bản lưu và biên nhận đã dùng cho vật phẩm của lượt này.
export async function preparePkResult(db, participants, actors, winningSide, writes) {
  const changed = new Map(writes.map(write => [write.playerId, write]));
  return Promise.all(participants.map(async member => {
    const hero = actors.find(actor => actor.controllerId === member.id && actor.modelType === 3);
    if (!hero) throw Error('Thiếu vị trí nhân vật khi ghi kết quả thách đấu.');
    const key = (hero.position < 20 ? 'left' : 'right') === winningSide ? 'Pkwincount' : 'Pklosecount';
    const write = changed.get(member.id);
    const record = write ?? await db.prepare('SELECT revision, save_json AS saveJson FROM game_saves WHERE user_id = ?')
      .bind(member.user_id).first();
    const save = record && JSON.parse(record.saveJson);
    const role = save && roleFor(save, member.role_id);
    if (!role) throw Error('Không tìm thấy nhân vật khi ghi kết quả thách đấu.');
    const before = role[key];
    const after = Math.min(2147483647, (Number.isSafeInteger(before) && before > 0 ? before : 0) + 1);
    const progress = [...(write?.progress ?? [])];
    if (before !== after) {
      role[key] = after;
      progress.push({path:[key], ...(before === undefined ? {} : {before}), after});
    }
    return { playerId: member.id, userId: member.user_id, roleId: member.role_id, revision: record.revision,
      saveJson: JSON.stringify(save), items: write?.items ?? [], progress, roles:write?.roles??[] };
  }));
}

export function stockRevisionGuards(writes) {
  return {
    sql: writes.map(() => ' AND EXISTS (SELECT 1 FROM game_saves WHERE user_id = ? AND revision = ?)').join(''),
    values: writes.flatMap(write => [write.userId, write.revision]),
  };
}

export function battleStockStatements(db, writes, matchId, settlement, now) {
  const winner = `EXISTS (SELECT 1 FROM game_battle_matches WHERE id = ? AND json_extract(state_json, '$.settlementId') = ?)`;
  return writes.flatMap(write => [
    db.prepare(`UPDATE game_saves SET revision = revision + 1, save_json = ?, updated_at = ?
      WHERE user_id = ? AND revision = ? AND ${winner}`)
      .bind(write.saveJson, now, write.userId, write.revision, matchId, settlement),
    db.prepare(`INSERT INTO game_inventory_receipts (user_id, revision, role_id, items_json)
      SELECT ?, ?, ?, ? WHERE ${winner} AND changes() = 1`)
      .bind(write.userId, write.revision + 1, write.roleId, JSON.stringify(write.progress?.length||write.roles?.length ? { items: write.items, progress: write.progress??[],roles:write.roles??[] } : write.items), matchId, settlement),
  ]);
}
