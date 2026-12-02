export const MAIL_STORAGE_POLICY={limit:500,batch:100,intervalMs:60000};
// Chỉ dọn phần dư đã hết quyền nhận đồ. Giữ khóa gửi/nhận để chống phát lại.
export async function compactMailbox(db,userId,roleId,now=Date.now()){
  const {limit,batch,intervalMs}=MAIL_STORAGE_POLICY;
  const claim=await db.prepare(`INSERT INTO game_mail_cleanup(user_id,role_id,next_at) VALUES(?,?,?)
    ON CONFLICT(user_id,role_id) DO UPDATE SET next_at=excluded.next_at
    WHERE game_mail_cleanup.next_at<=? RETURNING role_id`).bind(userId,roleId,now+intervalMs,now).first();
  if(!claim)return 0;
  const results=await db.batch([
    db.prepare(`WITH overflow AS MATERIALIZED (SELECT id FROM game_native_mail
      WHERE user_id=? AND role_id=? AND compacted_at IS NULL
      ORDER BY created_at DESC,id DESC LIMIT -1 OFFSET ${limit}),
      eligible AS (SELECT m.id FROM overflow o JOIN game_native_mail m ON m.id=o.id
        LEFT JOIN game_coop_rewards r ON r.id=m.reward_id
        WHERE (m.reward_id IS NOT NULL AND r.claimed_at IS NOT NULL)
        OR (m.reward_id IS NULL AND (m.deleted_at IS NOT NULL OR m.read_at IS NOT NULL)
          AND (m.attachments_json IS NULL OR m.attachments_claimed_at IS NOT NULL))
        ORDER BY m.created_at,m.id LIMIT ${batch})
      UPDATE game_native_mail SET content='',attachments_json=NULL,deleted_at=COALESCE(deleted_at,?),compacted_at=?
      WHERE id IN(SELECT id FROM eligible)`).bind(userId,roleId,now,now),
    db.prepare(`UPDATE game_coop_rewards SET reward_json='{"items":[],"choices":[],"coins":0,"silver":0,"exp":0,"petExp":0}'
      WHERE user_id=? AND role_id=? AND claimed_at IS NOT NULL
      AND id IN(SELECT reward_id FROM game_native_mail WHERE user_id=? AND role_id=? AND compacted_at=?)`)
      .bind(userId,roleId,userId,roleId,now),
  ]);
  return results[0]?.meta?.changes??0;
}
