// Chỉ chạy trong bảo trì, đúng một lần cho mã đợt đã cấu hình trên máy chủ.
export async function resetCharactersOnce(env) {
  const generation = env.GAME_RESET_GENERATION;
  if (env.GAME_MAINTENANCE !== '1' || !generation) return null;
  const claim = crypto.randomUUID(), now = Date.now(), db = env.DB;
  const tables = ['game_battle_rounds','game_battle_members','game_battle_matches',
    'game_native_mail','game_coop_rewards','game_inventory_receipts','game_coop_runs',
    'game_party_invites','game_party_members','game_parties','game_chat_messages',
    'game_private_chat_messages','game_friend_links','game_contact_settings','game_players','game_saves'];
  const permit = 'EXISTS (SELECT 1 FROM game_server_resets WHERE generation = ? AND claim = ?)';
  const steps = [db.prepare(`INSERT OR IGNORE INTO game_server_resets
    (generation,claim,completed_at,save_count,player_count)
    SELECT ?,?,?,(SELECT COUNT(*) FROM game_saves),(SELECT COUNT(*) FROM game_players)`)
    .bind(generation,claim,now)];
  for (const table of tables) steps.push(db.prepare(`DELETE FROM ${table} WHERE ${permit}`).bind(generation,claim));
  steps.push(db.prepare(`UPDATE game_party_maintenance SET next_at = 0 WHERE ${permit}`).bind(generation,claim));
  await db.batch(steps);
  return db.prepare('SELECT generation,completed_at,save_count,player_count FROM game_server_resets WHERE generation = ?').bind(generation).first();
}
