import { calculateRankingStats } from './engine.mjs';
export const RANKING_CATEGORIES = [
  ['pierce','Đâm'],['slash','Chém'],['hp','HP'],['magic','Ma công'],['combat','Lực chiến'],['challenge','Thách đấu'],
];
const flights = new WeakMap();
const json = (body,status=200) => Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
export const RANKING_INTERVAL_MS=24*60*60*1000;
const meta=state=>({updating:!!state.pending,updatedAt:state.completed_at||null,
  nextUpdateAt:state.completed_at?state.completed_at+RANKING_INTERVAL_MS:null});
// Chốt đồng thời sáu bảng sau mỗi 24 giờ. Kỳ cũ vẫn đọc được trong lúc dựng kỳ mới.
async function refresh(env, now) {
  const db=env.DB,lease=now+30000;
  let state=await db.prepare(`UPDATE game_ranking_refresh SET next_at=? WHERE id=1 AND next_at<=?
    AND (pending=1 OR completed_at<=?) RETURNING *`).bind(lease,now,now-RANKING_INTERVAL_MS).first();
  if(!state)return meta(await db.prepare('SELECT * FROM game_ranking_refresh WHERE id=1').first());
  try{
    if(!state.pending||!state.started_at){
      await db.batch([
        db.prepare('DELETE FROM game_ranking_stage WHERE EXISTS(SELECT 1 FROM game_ranking_refresh WHERE id=1 AND next_at=?)').bind(lease),
        db.prepare("UPDATE game_ranking_refresh SET pending=1,started_at=?,cursor='' WHERE id=1 AND next_at=?").bind(now,lease),
      ]);
      state={...state,pending:1,started_at:now,cursor:''};
    }
    // Quét theo khóa, chỉ đọc tối đa bốn bản lưu mỗi lượt, không sắp xếp toàn bộ JSON.
    const rows=(await db.prepare('SELECT user_id,save_json FROM game_saves WHERE user_id>? ORDER BY user_id LIMIT 4').bind(state.cursor).all()).results;
    const guard='EXISTS(SELECT 1 FROM game_ranking_refresh WHERE id=1 AND next_at=? AND started_at=?)';
    for(const row of rows){
      const roles=JSON.parse(row.save_json).characters??[];
      const stats=await calculateRankingStats(env,roles,state.started_at);
      const batch=[];
      roles.forEach((role,i)=>{
        const s=stats[i];
        batch.push(db.prepare(`INSERT INTO game_ranking_stage
          (user_id,role_id,name,sex,job,race,vip,pierce,slash,hp,magic,combat,challenge,losses)
          SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE ${guard}
          ON CONFLICT(user_id,role_id) DO UPDATE SET name=excluded.name,sex=excluded.sex,job=excluded.job,race=excluded.race,
          vip=excluded.vip,pierce=excluded.pierce,slash=excluded.slash,hp=excluded.hp,magic=excluded.magic,
          combat=excluded.combat,challenge=excluded.challenge,losses=excluded.losses`).bind(
            row.user_id,role.id,String(role.name),role.sex??0,role.job??0,role.race??0,s.vip,
            s.pierce,s.slash,s.hp,s.magic,s.combat,s.challenge,s.losses,lease,state.started_at));
      });
      batch.push(db.prepare(`UPDATE game_ranking_refresh SET cursor=? WHERE id=1 AND next_at=? AND started_at=?`).bind(row.user_id,lease,state.started_at));
      await db.batch(batch);
    }
    if(rows.length<4){
      // Chỉ công bố một lần khi đã tính đủ mọi tài khoản; không trộn thứ hạng hai kỳ.
      await db.batch([
        db.prepare('DELETE FROM game_role_rankings WHERE '+guard).bind(lease,state.started_at),
        db.prepare(`INSERT INTO game_role_rankings SELECT p.* FROM game_ranking_stage p
          JOIN game_saves s ON s.user_id=p.user_id WHERE ${guard}`).bind(lease,state.started_at),
        db.prepare(`UPDATE game_ranking_refresh SET pending=0,completed_at=?,started_at=0,cursor='' WHERE id=1 AND next_at=? AND started_at=?`).bind(now,lease,state.started_at),
      ]);
    }
    return meta(await db.prepare('SELECT * FROM game_ranking_refresh WHERE id=1').first());
  }finally{
    await db.prepare('UPDATE game_ranking_refresh SET next_at=? WHERE id=1 AND next_at=?').bind(Date.now()+2000,lease).run();
  }
}
export async function handleRankings(request,env){
  const url=new URL(request.url);
  if(url.pathname!=='/api/game/rankings')return null;
  if(request.method!=='GET')return json({error:'Phương thức không hợp lệ.'},405);
  const user=request.headers.get('OAI-Authenticated-User-Id');
  if(!user)return json({error:'Hãy đăng nhập trước.'},401);
  if(request.headers.get('X-Game-Account')!==user)return json({error:'Tài khoản đã thay đổi.'},409);
  if(!env.DB||!env.ASSETS)return json({error:'Máy chủ xếp hạng chưa sẵn sàng.'},503);
  const category=RANKING_CATEGORIES.find(([key])=>key===url.searchParams.get('category'));
  if(!category)return json({error:'Mục xếp hạng không hợp lệ.'},400);
  const roleId=Number(request.headers.get('X-Game-Role'));
  try {
  const own=await env.DB.prepare(`SELECT 1 AS ok FROM game_saves s,json_each(s.save_json,'$.characters') r
    WHERE s.user_id=? AND json_extract(r.value,'$.id')=?`).bind(user,roleId).first();
  if(!own)return json({error:'Nhân vật không thuộc tài khoản.'},403);
    let flight=flights.get(env.DB);
    if(!flight){flight=refresh(env,Date.now());flights.set(env.DB,flight);flight.finally(()=>{if(flights.get(env.DB)===flight)flights.delete(env.DB)}).catch(()=>{});}
    await flight;
    const key=category[0],order=key==='challenge'?'challenge DESC,losses ASC,user_id,role_id':key+' DESC,user_id,role_id';
    // Mở bảng chỉ đọc điểm đã chốt, không nối vào JSON bản lưu của toàn máy chủ.
    const cte=`WITH ranked AS (SELECT t.*,COALESCE(1500000000+p.character_no,0) wire_id,
      ROW_NUMBER() OVER(ORDER BY ${order.split(',').map(v=>'t.'+v).join(',')}) rank
      FROM game_role_rankings t LEFT JOIN game_players p ON p.user_id=t.user_id AND p.role_id=t.role_id)`;
    const size=Math.max(1,Math.min(30,Math.trunc(Number(url.searchParams.get('size')))||10));
    const requested=Math.max(0,Math.trunc(Number(url.searchParams.get('page')))||0);
    const query=cte+`, own AS (SELECT rank,${key} score,losses FROM ranked WHERE user_id=? AND role_id=?),
      summary AS (SELECT COUNT(*) total,(SELECT rank FROM own) self_rank,(SELECT score FROM own) self_score,
        (SELECT losses FROM own) self_losses FROM ranked),
      selection AS (SELECT MAX(0,MIN(CAST((total-1)/? AS INTEGER),CASE WHEN ?=127
        THEN CAST((COALESCE(self_rank,1)-1)/? AS INTEGER) ELSE ? END)) page FROM summary)
      SELECT summary.*,selection.page,f.pending,f.completed_at,r.wire_id id,r.name,r.sex,r.job,r.race,r.vip,r.rank,r.${key} score,r.losses
      FROM summary CROSS JOIN selection CROSS JOIN game_ranking_refresh f LEFT JOIN ranked r
        ON r.rank>selection.page*? AND r.rank<=(selection.page+1)*? WHERE f.id=1 ORDER BY r.rank`;
    const result=(await env.DB.prepare(query).bind(user,roleId,size,requested,size,requested,size,size).all()).results;
    const first=result[0];
    const rows=result.filter(r=>r.rank!==null).map(r=>Object.fromEntries(['id','name','sex','job','race','vip','rank','score','losses'].map(k=>[k,r[k]])));
    const self=first.self_rank===null?null:{rank:first.self_rank,score:first.self_score,losses:first.self_losses};
    const status=meta({pending:first.pending,completed_at:first.completed_at});
    return json({...status,refreshAfterMs:status.updating?2000:30000,category:key,label:category[1],total:first.total,page:first.page,size,self,rows});
  }catch(error){console.error('rankings',error);return json({error:'Chưa tải được bảng xếp hạng. Hãy thử lại.'},503);}
}
