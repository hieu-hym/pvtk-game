import {readFileSync} from 'node:fs';
import {createPublicKey,verify} from 'node:crypto';
import {pathToFileURL} from 'node:url';
const tables=['game_saves','game_players','game_inventory_receipts','game_coop_rewards','game_native_mail'];
// Chỉ tin chữ ký của máy chủ nguồn; không ghi đè tài khoản đã nhập hoặc đang có dữ liệu.
export function importAccount(db,bundle,publicKey=JSON.parse(readFileSync(new URL('./account-export-public-key.json',import.meta.url)))) {
 if(bundle.format!=='pvtk-signed-export-v1'||typeof bundle.payload!=='string'||!verify(null,Buffer.from(bundle.payload),createPublicKey({key:publicKey,format:'jwk'}),Buffer.from(bundle.signature||'','base64')))throw Error('Tệp tài khoản sai chữ ký.');
 const data=JSON.parse(bundle.payload),id=data.accountId;
 if(data.format!=='pvtk-account-v1'||typeof id!=='string'||!id||data.tables.game_saves.length!==1)throw Error('Tệp tài khoản không hợp lệ.');
 for(const table of tables)if(!Array.isArray(data.tables[table])||data.tables[table].some(row=>row.user_id!==id))throw Error('Dữ liệu không thuộc cùng tài khoản.');
 db.exec('BEGIN IMMEDIATE');
 try {
  if(db.prepare('SELECT 1 FROM game_saves WHERE user_id=?').get(id))throw Error('Tài khoản đã có dữ liệu; không ghi đè.');
  for(const table of tables){
   const allowed=new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(c=>c.name));
   if(table==='game_native_mail')db.prepare('DELETE FROM game_native_mail WHERE user_id=?').run(id); // Thay thư thưởng tự sinh bằng đúng bản đã xuất.
   for(const original of data.tables[table]){
    const row={...original};
    if(table==='game_native_mail')delete row.id;
    if(table==='game_players'){delete row.character_no;row.seen_at=0;} // ID công khai do VPS cấp; giữ ID nội bộ.
    const cols=Object.keys(row);if(cols.some(c=>!allowed.has(c)))throw Error('Cấu trúc VPS chưa tương thích: '+table);
    db.prepare(`INSERT INTO ${table} (${cols.map(c=>'"'+c+'"').join(',')}) VALUES (${cols.map(()=>'?').join(',')})`).run(...cols.map(c=>row[c]));
   }
  }
  db.exec('COMMIT');return {accountId:id,exportId:data.exportId,characters:JSON.parse(data.tables.game_saves[0].save_json).characters?.length||0};
 }catch(error){db.exec('ROLLBACK');throw error;}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const {DatabaseSync}=await import('node:sqlite');
 if(process.argv.length!==4)throw Error('Cách dùng: node import-account.mjs /đường/dẫn/game.sqlite /đường/dẫn/PVTK_TaiKhoan.json');
 const db=new DatabaseSync(process.argv[2]);db.exec('PRAGMA foreign_keys=ON');
 try{console.log(JSON.stringify(importAccount(db,JSON.parse(readFileSync(process.argv[3],'utf8')))));}finally{db.close();}
}
