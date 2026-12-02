// Bản chụp tài khoản được ký trên máy chủ, không đưa khóa bí mật xuống trình duyệt.
export const exportTables = ['game_saves','game_players','game_inventory_receipts','game_coop_rewards','game_native_mail'];
const reply = (error,status) => Response.json({error},{status,headers:{'Cache-Control':'no-store'}});
export async function handleAccountExport(request, env) {
 const url=new URL(request.url);
 if(url.pathname!=='/api/game/account-export')return null;
 if(request.method!=='POST')return reply('Cần dùng phương thức POST.',405);
 const userId=request.headers.get('OAI-Authenticated-User-Id');
 if(!userId)return reply('Cần đăng nhập.',401);
 if(request.headers.get('X-Game-Account')!==userId||request.headers.get('Origin')!==url.origin)return reply('Tài khoản hoặc nguồn yêu cầu không hợp lệ.',403);
 if(env.GAME_MAINTENANCE==='1')return reply('Máy chủ đang bảo trì.',503);
 if(!env.GAME_EXPORT_SIGNING_KEY)return reply('Máy chủ chưa cấu hình xuất tài khoản.',503);
 try {
  const now=Date.now();
  const queries=exportTables.map(table=>env.DB.prepare(`SELECT * FROM ${table} WHERE user_id=?`).bind(userId));
  const busy=env.DB.prepare(`SELECT 1 FROM game_battle_members b JOIN game_battle_matches m ON m.id=b.match_id
   WHERE b.user_id=? AND m.status IN ('active','pending') AND m.expires_at>? LIMIT 1`).bind(userId,now);
  const rows=await env.DB.batch([busy,...queries]);
  if(rows[0].results.length)return reply('Kết thúc trận và lời mời thách đấu đang chờ trước khi xuất dữ liệu.',409);
  if(!rows[1].results.length)return reply('Tài khoản chưa có dữ liệu game.',404);
  const payload=JSON.stringify({format:'pvtk-account-v1',exportId:crypto.randomUUID(),accountId:userId,exportedAt:now,tables:Object.fromEntries(exportTables.map((table,i)=>[table,rows[i+1].results]))});
  const key=await crypto.subtle.importKey('jwk',JSON.parse(env.GAME_EXPORT_SIGNING_KEY),{name:'Ed25519'},false,['sign']);
  const signature=new Uint8Array(await crypto.subtle.sign('Ed25519',key,new TextEncoder().encode(payload)));
  return Response.json({format:'pvtk-signed-export-v1',payload,signature:btoa(String.fromCharCode(...signature))},{headers:{'Cache-Control':'private, no-store','Content-Type':'application/json; charset=utf-8','Content-Disposition':'attachment; filename="PVTK_TaiKhoan_'+now+'.json"','X-Content-Type-Options':'nosniff'}});
 } catch(error) { console.error('Xuất tài khoản thất bại',error?.message); return reply('Chưa xuất được dữ liệu. Vui lòng thử lại.',500); }
}
