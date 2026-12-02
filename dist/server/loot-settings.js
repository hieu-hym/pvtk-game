// Đọc mỗi trận thắng để các Worker cùng dùng đúng bản cấu hình đã lưu.
export async function readLootSettings(db){
 if(!db)return {revision:0,settings:null};
 const row=await db.prepare('SELECT revision,settings_json FROM game_loot_settings WHERE id=1').first();
 return row?{revision:row.revision,settings:JSON.parse(row.settings_json)}:{revision:0,settings:null};
}
