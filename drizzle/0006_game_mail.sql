CREATE TABLE game_native_mail (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES game_saves(user_id) ON DELETE CASCADE,
  role_id INTEGER NOT NULL CHECK (role_id > 0),
  kind INTEGER NOT NULL CHECK (kind IN (8, 32)),
  reward_id TEXT UNIQUE REFERENCES game_coop_rewards(id) ON DELETE CASCADE,
  sender_user_id TEXT,
  sender_role_id INTEGER,
  sender_name TEXT NOT NULL,
  content TEXT NOT NULL,
  send_key TEXT,
  created_at INTEGER NOT NULL,
  read_at INTEGER,
  deleted_at INTEGER,
  UNIQUE (sender_user_id, sender_role_id, send_key),
  CHECK (kind = 8 AND reward_id IS NOT NULL OR kind = 32 AND reward_id IS NULL)
);
--> statement-breakpoint
CREATE INDEX game_native_mail_inbox ON game_native_mail(user_id, role_id, created_at DESC, id DESC)
WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX game_players_mail_name ON game_players(name);
--> statement-breakpoint
CREATE TRIGGER deliver_coop_reward_mail AFTER INSERT ON game_coop_rewards
WHEN NEW.claimed_at IS NULL
BEGIN
  INSERT INTO game_native_mail (user_id, role_id, kind, reward_id, sender_name, content, created_at)
  VALUES (NEW.user_id, NEW.role_id, 8, NEW.id, 'Hệ thống', 'Phần thưởng vượt ải tổ đội.', NEW.granted_at);
END;
