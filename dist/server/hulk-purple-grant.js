import { hulkPurpleItems } from './hulk-purple-items.js';
import { retiredItem } from './retired-items.js';

const TARGET = { id: '5e6c627e-e8f5-478e-b03f-af515b3ae5fa', user: 'D04wagd1RyQDjXPbFHYvG1yhSo2XqLHVL4ORfDiFaXyNHuCEqVZq1x', role: 1001, name: 'Hulk' };
const SENDER = 'system:hulk-purple-20261125';
const KEY_HASH = '3fd8184d7ecf36392ab68987358768397823062f797cba01d04b31be0f1b5e47';
const PATH = '/api/admin/hulk-purple-grant';
const reply = (data, status=200) => Response.json(data, {status, headers:{'Cache-Control':'no-store'}});

// Lệnh cấp cố định, chỉ đúng Hulk; không nhận tên, mã đồ hay số lượng từ yêu cầu.
export async function handleHulkPurpleGrant(request, env) {
  if (new URL(request.url).pathname !== PATH) return null;
  if (request.method !== 'POST') return reply({error:'method_not_allowed'},405);
  const token = request.headers.get('X-Grant-Authorization') || '';
  if (token.length !== 64) return reply({error:'unauthorized'},403);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token)));
  if (Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('') !== KEY_HASH) return reply({error:'unauthorized'},403);
  const db=env.DB;
  const target=await db.prepare(`SELECT player.id FROM game_players player JOIN game_saves saved ON saved.user_id=player.user_id
    WHERE player.id=? AND player.user_id=? AND player.role_id=? AND player.name=? COLLATE BINARY
    AND EXISTS(SELECT 1 FROM json_each(saved.save_json,'$.characters') role
      WHERE json_extract(role.value,'$.id')=player.role_id AND json_extract(role.value,'$.name')=player.name COLLATE BINARY)`)
    .bind(TARGET.id,TARGET.user,TARGET.role,TARGET.name).first();
  if(!target)return reply({error:'target_changed'},409);
  const ids=hulkPurpleItems.filter(id=>!retiredItem(id));
  if(ids.length!==523||new Set(ids).size!==ids.length)return reply({error:'catalog_changed'},409);
  const groups=[];
  for(let i=0;i<ids.length;i+=3)groups.push({key:'hulk-purple-20261125:'+String(i/3+1).padStart(3,'0'),
    items:ids.slice(i,i+3).map(itemId=>({itemId,quantity:1}))});
  // Một câu INSERT nguyên tử; khóa thư duy nhất chặn cả gọi lặp và gọi đồng thời.
  await db.prepare(`INSERT OR IGNORE INTO game_native_mail
    (user_id,role_id,kind,sender_user_id,sender_role_id,sender_name,content,send_key,created_at,attachments_json)
    SELECT ?,?,32,?,0,'Hệ thống','Cấp toàn bộ trang bị tím: mỗi mẫu một món.',json_extract(entry.value,'$.key'),?,json_extract(entry.value,'$.items')
    FROM json_each(?) entry
    WHERE (SELECT COUNT(*) FROM game_native_mail WHERE user_id=? AND role_id=? AND deleted_at IS NULL)
      + ? - (SELECT COUNT(*) FROM game_native_mail WHERE sender_user_id=? AND sender_role_id=0) <= 500
    AND EXISTS(SELECT 1 FROM game_players WHERE id=? AND user_id=? AND role_id=? AND name=? COLLATE BINARY)`)
    .bind(TARGET.user,TARGET.role,SENDER,Date.now(),JSON.stringify(groups),TARGET.user,TARGET.role,groups.length,SENDER,
      TARGET.id,TARGET.user,TARGET.role,TARGET.name).run();
  const row=await db.prepare(`SELECT COUNT(*) AS letters,SUM(json_array_length(attachments_json)) AS items
    FROM game_native_mail WHERE sender_user_id=? AND sender_role_id=0 AND user_id=? AND role_id=?`)
    .bind(SENDER,TARGET.user,TARGET.role).first();
  if(row.letters!==groups.length||row.items!==ids.length)return reply({error:'mailbox_full',letters:row.letters,items:row.items||0},409);
  return reply({sent:true,player:TARGET.name,playerId:TARGET.id,items:row.items,letters:row.letters});
}
