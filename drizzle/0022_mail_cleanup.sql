ALTER TABLE game_native_mail ADD COLUMN compacted_at INTEGER;
--> statement-breakpoint
CREATE INDEX game_mail_uncompacted ON game_native_mail(user_id,role_id,created_at DESC,id DESC) WHERE compacted_at IS NULL;
--> statement-breakpoint
CREATE INDEX game_battle_members_player ON game_battle_members(player_id,user_id,match_id);
--> statement-breakpoint
CREATE TABLE game_mail_cleanup (
  user_id TEXT NOT NULL REFERENCES game_saves(user_id) ON DELETE CASCADE,
  role_id INTEGER NOT NULL,
  next_at INTEGER NOT NULL,
  PRIMARY KEY(user_id,role_id)
);
