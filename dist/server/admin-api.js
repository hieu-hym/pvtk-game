import {readPackedGameJson} from './packed-game-data.js';
import {readLootSettings} from './loot-settings.js';
import {loadRoleCatalog} from './catalog.mjs';
import {retiredItem} from './retired-items.js';
import {clientEpoch} from './pages.js';
const UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const HEADERS={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin'};
const reply=(data,status=200)=>Response.json(data,{status,headers:HEADERS});
class AdminError extends Error{constructor(status,message){super(message);this.status=status;}}
const need=(ok,status,message)=>{if(!ok)throw new AdminError(status,message);};
const integer=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const catalog=env=>readPackedGameJson(env,'/data/admin-catalog.json');
export function isGameAdmin(request,env){
 const id=request.headers.get('OAI-Authenticated-User-Id'),email=request.headers.get('OAI-Authenticated-User-Email')?.trim().toLowerCase();
 const emails=String(env.GAME_ADMIN_EMAILS||'').split(',').map(s=>s.trim().toLowerCase()).filter(Boolean);
 return !!id&&id.length<=512&&!!email&&emails.includes(email);
}
function text(value,max,empty=false){
 need(typeof value==='string',400,'Nội dung không hợp lệ.');const s=value.trim();
 need((empty||s.length>0)&&s.length<=max&&!/[<>\x00-\x08\x0b\x0c\x0e-\x1f\x7f]|\/[cipb]/i.test(s),400,'Nội dung quá dài hoặc chứa ký hiệu định dạng không hợp lệ.');return s;
}
async function body(request){
 need(request.headers.get('Content-Type')?.split(';')[0]==='application/json'&&request.body,415,'Cần gửi dữ liệu JSON.');
 const reader=request.body.getReader();let length=0;const parts=[];
 try{for(;;){const x=await reader.read();if(x.done)break;length+=x.value.length;need(length<=65536,413,'Dữ liệu vượt giới hạn.');parts.push(x.value);}const bytes=new Uint8Array(length);let p=0;for(const x of parts){bytes.set(x,p);p+=x.length;}const value=JSON.parse(new TextDecoder().decode(bytes));need(value&&typeof value==='object'&&!Array.isArray(value),400,'Dữ liệu không hợp lệ.');return value;}catch(e){if(e instanceof AdminError)throw e;throw new AdminError(400,'JSON không hợp lệ.');}finally{reader.releaseLock();}
}
async function previous(db,id,actor,action,payload){
 const row=await db.prepare('SELECT actor_id,action,payload_json,result_json FROM game_admin_actions WHERE request_id=?').bind(id).first();
 if(!row)return null;need(row.actor_id===actor&&row.action===action&&row.payload_json===payload,409,'Mã thao tác đã dùng cho nội dung khác.');return JSON.parse(row.result_json);
}
function audit(db,id,actor,action,payload,result,now,condition='1',bindings=[]){
 return db.prepare(`INSERT OR IGNORE INTO game_admin_actions(request_id,actor_id,action,payload_json,result_json,created_at)
 SELECT ?,?,?,?,?,? WHERE ${condition}`).bind(id,actor,action,payload,JSON.stringify(result),now,...bindings);
}
async function grant(db,env,actor,data,now){
 const t=data.target;need(t&&typeof t.accountId==='string'&&t.accountId.length<=512&&integer(t.roleId,1,2147483647),400,'Chọn nhân vật nhận.');
 const targetName=text(t.name,16),all=await catalog(env),offer=all.items.find(i=>i.id===data.itemId);
 need(offer?.gear&&!retiredItem(offer.id),400,'Trang bị không tồn tại hoặc đã thu hồi.');
 need(integer(data.quantity,1,30)&&integer(data.star,0,offer.starMax)&&typeof data.bound==='boolean',400,'Số lượng hoặc sao không hợp lệ.');
 const note=text(data.note??'',100,true)||'Trang bị do quản trị viên gửi.';
 const target={accountId:t.accountId,roleId:t.roleId,name:targetName};
 const payload=JSON.stringify({target,itemId:offer.id,quantity:data.quantity,star:data.star,bound:data.bound,note});
 const old=await previous(db,data.requestId,actor,'grant',payload);if(old)return old;
 const native=(await loadRoleCatalog(env,[{inventory:[{itemId:offer.id,slot:0}]}])).item(offer.id);need(native,409,'Thiếu định nghĩa trang bị trên máy chủ.');
 const gifts=Array.from({length:data.quantity},()=>({itemId:offer.id,quantity:1,bound:data.bound||!!native.autoBinding,...(data.star?{star:data.star}:{})}));
 const letters=[];for(let i=0;i<gifts.length;i+=3)letters.push({key:data.requestId+':'+i/3,items:gifts.slice(i,i+3)});
 const result={sent:true,requestId:data.requestId,target:{name:targetName,roleId:t.roleId},item:{id:offer.id,name:offer.name},quantity:data.quantity,letters:letters.length};
 const targetGuard=`EXISTS(SELECT 1 FROM game_saves s,json_each(s.save_json,'$.characters') r WHERE s.user_id=? AND json_extract(r.value,'$.id')=? AND json_extract(r.value,'$.name')=?)`;
 const capacity=`(SELECT COUNT(*) FROM game_native_mail WHERE user_id=? AND role_id=? AND deleted_at IS NULL)+?<=500`;
 await db.batch([
  audit(db,data.requestId,actor,'grant',payload,result,now,targetGuard+' AND '+capacity,[t.accountId,t.roleId,targetName,t.accountId,t.roleId,letters.length]),
  db.prepare(`INSERT OR IGNORE INTO game_native_mail(user_id,role_id,kind,sender_user_id,sender_role_id,sender_name,content,send_key,created_at,attachments_json)
  SELECT ?,?,32,'system:game-admin',0,'Quản trị',?,json_extract(v.value,'$.key'),?,json_extract(v.value,'$.items') FROM json_each(?) v
  WHERE EXISTS(SELECT 1 FROM game_admin_actions WHERE request_id=? AND actor_id=? AND payload_json=?)`)
  .bind(t.accountId,t.roleId,note,now,JSON.stringify(letters),data.requestId,actor,payload)
 ]);
 const done=await previous(db,data.requestId,actor,'grant',payload);need(done,409,'Nhân vật đã đổi tên/không còn tồn tại hoặc hộp thư đầy.');return done;
}
function validateSettings(value,all){
 need(value&&Number.isFinite(value.normalChance)&&value.normalChance>=0&&value.normalChance<=1&&Number.isFinite(value.bossChance)&&value.bossChance>=0&&value.bossChance<=1,400,'Tỷ lệ phải từ 0 đến 100%.');
 need(Array.isArray(value.rules)&&value.rules.length<=200,400,'Tối đa 200 quy tắc rơi.');
 const signatures=new Set();const rules=value.rules.map(r=>{
  const item=all.items.find(i=>i.id===r.itemId);need(item&&!retiredItem(item.id)&&UUID.test(r.id||''),400,'Vật phẩm hoặc mã quy tắc không hợp lệ.');
  need(Number.isFinite(r.chance)&&r.chance>=0&&r.chance<=1&&integer(r.quantity,1,10)&&typeof r.enabled==='boolean',400,'Tỷ lệ/số lượng quy tắc không hợp lệ.');
  for(const[field,rows]of [['mapId',all.maps],['groupId',all.groups],['monsterId',all.monsters]])need(r[field]===0||rows.some(x=>x.id===r[field]),400,'Nơi rơi không tồn tại.');
  const rule={id:r.id,itemId:r.itemId,mapId:r.mapId,groupId:r.groupId,monsterId:r.monsterId,chance:r.chance,quantity:r.quantity,enabled:r.enabled};
  const key=[r.itemId,r.mapId,r.groupId,r.monsterId].join(':');need(!signatures.has(key),400,'Có hai quy tắc trùng vật phẩm và nơi rơi.');signatures.add(key);return rule;
 });
 need(new Set(rules.map(r=>r.id)).size===rules.length,400,'Mã quy tắc bị trùng.');return {normalChance:value.normalChance,bossChance:value.bossChance,rules};
}
async function saveLoot(db,env,actor,data,now){
 need(integer(data.revision,0,Number.MAX_SAFE_INTEGER-1),400,'Phiên cấu hình không hợp lệ.');const settings=validateSettings(data.settings,await catalog(env));
 const payload=JSON.stringify({revision:data.revision,settings}),old=await previous(db,data.requestId,actor,'loot',payload);if(old)return old;
 const result={saved:true,revision:data.revision+1,settings};
 await db.batch([
  audit(db,data.requestId,actor,'loot',payload,result,now,'coalesce((SELECT revision FROM game_loot_settings WHERE id=1),0)=?',[data.revision]),
  db.prepare(`INSERT INTO game_loot_settings(id,revision,settings_json,updated_at) SELECT 1,?,?,?
  WHERE EXISTS(SELECT 1 FROM game_admin_actions WHERE request_id=? AND actor_id=? AND payload_json=?)
  ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,settings_json=excluded.settings_json,updated_at=excluded.updated_at WHERE game_loot_settings.revision=?`)
  .bind(data.revision+1,JSON.stringify(settings),now,data.requestId,actor,payload,data.revision)
 ]);
 const done=await previous(db,data.requestId,actor,'loot',payload);need(done,409,'Cấu hình đã được sửa ở cửa sổ khác. Tải lại cấu hình trước khi lưu.');return done;
}
async function announce(db,actor,data,now){
 const message=text(data.message,500),payload=JSON.stringify({message}),old=await previous(db,data.requestId,actor,'announce',payload);if(old)return old;
 const result={sent:true,requestId:data.requestId,message};
 await db.batch([audit(db,data.requestId,actor,'announce',payload,result,now),db.prepare(`INSERT OR IGNORE INTO game_admin_announcements(request_id,body,created_at)
 SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM game_admin_actions WHERE request_id=? AND actor_id=? AND payload_json=?)`).bind(data.requestId,message,now,data.requestId,actor,payload)]);
 return await previous(db,data.requestId,actor,'announce',payload);
}
// Xóa tin thật và giữ biên nhận để mọi máy đang chơi gỡ đúng thông báo.
async function deleteAnnouncement(db,actor,data,now){
 need(integer(data.announcementId,1,Number.MAX_SAFE_INTEGER),400,'Mã thông báo không hợp lệ.');
 const payload=JSON.stringify({announcementId:data.announcementId}),old=await previous(db,data.requestId,actor,'delete-announcement',payload);if(old)return old;
 const result={deleted:true,requestId:data.requestId,announcementId:data.announcementId};
 await db.batch([
  audit(db,data.requestId,actor,'delete-announcement',payload,result,now,'EXISTS(SELECT 1 FROM game_admin_announcements WHERE id=?)',[data.announcementId]),
  db.prepare(`INSERT OR IGNORE INTO game_admin_announcement_deletions(announcement_id,created_at)
  SELECT id,? FROM game_admin_announcements WHERE id=? AND EXISTS(SELECT 1 FROM game_admin_actions WHERE request_id=? AND actor_id=? AND payload_json=?)`)
  .bind(now,data.announcementId,data.requestId,actor,payload),
  db.prepare(`DELETE FROM game_admin_announcements WHERE id=? AND EXISTS(SELECT 1 FROM game_admin_actions WHERE request_id=? AND actor_id=? AND payload_json=?)`)
  .bind(data.announcementId,data.requestId,actor,payload),
  db.prepare('DELETE FROM game_admin_announcement_deletions WHERE id IN (SELECT id FROM game_admin_announcement_deletions WHERE created_at<=? LIMIT 40)').bind(now-86400000)
 ]);
 const done=await previous(db,data.requestId,actor,'delete-announcement',payload);need(done,404,'Thông báo không còn tồn tại. Tải lại danh sách.');return done;
}
export async function readAnnouncements(db,after,now,afterRemoval=null){
 const rows=(await db.prepare(`SELECT 0 AS removal,id,body AS text,created_at AS createdAt,NULL AS announcementId FROM
 (SELECT id,body,created_at FROM game_admin_announcements WHERE id>? AND created_at>? ORDER BY id ${after===null?'DESC':'ASC'} LIMIT 20)
 UNION ALL SELECT 1 AS removal,id,NULL AS text,NULL AS createdAt,announcement_id AS announcementId FROM
 (SELECT id,announcement_id FROM game_admin_announcement_deletions WHERE id>? AND created_at>? ORDER BY id ${afterRemoval===null?'DESC':'ASC'} LIMIT 50)`)
 .bind(after??0,now-86400000,afterRemoval??0,now-86400000).all()).results;
 const results=rows.filter(r=>!r.removal).map(({id,text,createdAt})=>({id,text,createdAt})).sort((a,b)=>a.id-b.id);
 const removals=rows.filter(r=>r.removal).map(({id,announcementId})=>({id,announcementId})).sort((a,b)=>a.id-b.id);
 return {announcements:results.map(r=>({...r,channel:6,announcement:true,name:'Hệ thống'})),afterAnnouncement:results.at(-1)?.id??after??0,announcementRemovals:removals,afterAnnouncementRemoval:removals.at(-1)?.id??afterRemoval??0};
}
export async function handleGameAdmin(request,env){
 const url=new URL(request.url),path=url.pathname;if(!['/admin','/admin.html','/api/game/loot-config','/api/game/native-notice','/api/admin/native-notice','/api/admin/session','/api/admin/catalog','/api/admin/characters','/api/admin/loot','/api/admin/history','/api/admin/grant','/api/admin/announce','/api/admin/announcements','/api/admin/announcements/delete'].includes(path))return null;
 const actor=request.headers.get('OAI-Authenticated-User-Id');
 if(path==='/api/game/native-notice'){
  if(request.method!=='GET')return reply({error:'Không hỗ trợ phương thức.'},405);
  if(!actor||request.headers.get('X-Game-Account')!==actor)return reply({error:'Cần đăng nhập.'},401);
  const row=await env.DB.prepare('SELECT title,body,revision FROM game_native_notice WHERE id=1').first();return reply({notice:row??null});
 }
 if(path==='/api/game/loot-config'){
  if(request.method!=='GET')return reply({error:'Không hỗ trợ phương thức.'},405);
  if(!actor||request.headers.get('X-Game-Account')!==actor)return reply({error:'Cần đăng nhập.'},401);
  return reply({...await readLootSettings(env.DB),canAdmin:isGameAdmin(request,env)});
 }
 if(!actor){if(path==='/admin'||path==='/admin.html')return new Response(null,{status:303,headers:{...HEADERS,Location:'/login?return_to=%2Fadmin'}});return reply({error:'Cần đăng nhập.'},401);}
 if(!isGameAdmin(request,env))return reply({error:'Tài khoản không có quyền quản trị.'},403);
 try{
  if(path==='/admin'||path==='/admin.html'){
   need(request.method==='GET'||request.method==='HEAD',405,'Không hỗ trợ phương thức.');
   const asset=await env.ASSETS.fetch(new Request(new URL('/admin.html',url)));need(asset.ok,503,'Chưa tải được công cụ quản trị.');
   return new Response(request.method==='HEAD'?null:asset.body,{headers:{...HEADERS,'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"}});
  }
  const db=env.DB;
  if(request.method==='GET'){
   if(path==='/api/admin/native-notice')return reply({notice:await db.prepare('SELECT title,body,revision FROM game_native_notice WHERE id=1').first()??null});
   if(path==='/api/admin/session')return reply({userId:actor,email:request.headers.get('OAI-Authenticated-User-Email'),epoch:clientEpoch});
   if(path==='/api/admin/catalog')return reply(await catalog(env));
   if(path==='/api/admin/announcements'){
    const raw=url.searchParams.get('before'),before=raw===null?null:Number(raw);need(before===null||/^\d{1,16}$/.test(raw)&&integer(before,1,Number.MAX_SAFE_INTEGER),400,'Mốc danh sách không hợp lệ.');
    const rows=(await db.prepare('SELECT id,body AS message,created_at AS createdAt FROM game_admin_announcements WHERE (? IS NULL OR id<?) ORDER BY id DESC LIMIT 51').bind(before,before).all()).results;
    const announcements=rows.slice(0,50);return reply({announcements,nextBefore:rows.length>50?announcements.at(-1).id:null});
   }
   if(path==='/api/admin/characters'){
    const q=text(url.searchParams.get('q')??'',64,true),number=/^\d+$/.test(q)?Number(q):0;
    const rows=await db.prepare(`SELECT s.user_id AS accountId,json_extract(r.value,'$.id') AS roleId,json_extract(r.value,'$.name') AS name,
    json_extract(r.value,'$.level') AS level,json_extract(s.save_json,'$.accounts[0].name') AS accountName,
    p.id AS playerId,CASE WHEN p.character_no IS NOT NULL THEN 1500000000+p.character_no ELSE NULL END AS wireId,p.seen_at AS seenAt
    FROM game_saves s,json_each(s.save_json,'$.characters') r LEFT JOIN game_players p ON p.user_id=s.user_id AND p.role_id=json_extract(r.value,'$.id')
    WHERE (?='' OR instr(lower(json_extract(r.value,'$.name')),lower(?))>0 OR json_extract(r.value,'$.id')=? OR p.character_no=?-1500000000 OR p.id=?)
    ORDER BY json_extract(r.value,'$.name'),s.user_id LIMIT 50`).bind(q,q,number,number,q).all();return reply({characters:rows.results});
   }
   if(path==='/api/admin/loot'){
    const [live,base]=await Promise.all([readLootSettings(db),readPackedGameJson(env,'/data/equipment-loot-policy.json')]);
    const defaults={normalChance:base.normal.one,bossChance:base.boss.one+base.boss.two+base.boss.red,rules:[]};
    return reply({...live,locked:!!base.regional,settings:base.regional ? defaults : live.settings??defaults});
   }
   if(path==='/api/admin/history')return reply({actions:(await db.prepare('SELECT request_id,action,payload_json,result_json,created_at FROM game_admin_actions ORDER BY created_at DESC,request_id LIMIT 50').all()).results});
   return reply({error:'Không tìm thấy chức năng.'},404);
  }
  need(request.method==='POST',405,'Không hỗ trợ phương thức.');
  need(request.headers.get('Origin')===url.origin&&request.headers.get('X-Admin-Request')==='1',403,'Nguồn yêu cầu không hợp lệ.');
  need(request.headers.get('X-Admin-Account')===actor,409,'Tài khoản đã thay đổi. Tải lại công cụ.');
  const data=await body(request);need(UUID.test(data.requestId||''),400,'Thiếu mã thao tác.');
  if(path==='/api/admin/native-notice'){
   const title=text(data.title,120),message=text(data.message,8000),payload=JSON.stringify({title,message});
   const old=await previous(db,data.requestId,actor,'native-notice',payload);if(old)return reply(old);
   const result={saved:true,requestId:data.requestId,title,message};
   await db.batch([audit(db,data.requestId,actor,'native-notice',payload,result,Date.now()),db.prepare(`INSERT INTO game_native_notice(id,title,body,revision) SELECT 1,?,?,? WHERE EXISTS(SELECT 1 FROM game_admin_actions WHERE request_id=? AND actor_id=? AND payload_json=?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,body=excluded.body,revision=excluded.revision WHERE game_native_notice.revision<>excluded.revision`).bind(title,message,data.requestId,data.requestId,actor,payload)]);
   return reply(await previous(db,data.requestId,actor,'native-notice',payload));
  }
  if(path==='/api/admin/grant')return reply(await grant(db,env,actor,data,Date.now()));
  if(path==='/api/admin/loot'){
   const policy=await readPackedGameJson(env,'/data/equipment-loot-policy.json');
   need(!policy.regional,409,'Luật rơi theo khu đang áp dụng. Tỷ lệ và quy tắc tùy chỉnh đang khóa.');
   return reply(await saveLoot(db,env,actor,data,Date.now()));
  }
  if(path==='/api/admin/announce')return reply(await announce(db,actor,data,Date.now()));
  if(path==='/api/admin/announcements/delete')return reply(await deleteAnnouncement(db,actor,data,Date.now()));
  return reply({error:'Không tìm thấy chức năng.'},404);
 }catch(e){if(e instanceof AdminError)return reply({error:e.message},e.status);console.error('[Quản trị]',e?.message);return reply({error:'Chưa hoàn tất thao tác. Có thể gửi lại cùng mã thao tác để kiểm tra kết quả.'},503);}
}
