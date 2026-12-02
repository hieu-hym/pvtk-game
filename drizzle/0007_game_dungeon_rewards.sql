-- Giữ các thư cũ và mã thư khi cho phép thêm thưởng theo từng lượt phó bản.
DROP TRIGGER deliver_coop_reward_mail;
--> statement-breakpoint
DROP INDEX game_native_mail_inbox;
--> statement-breakpoint
ALTER TABLE game_native_mail RENAME TO game_native_mail_previous;
--> statement-breakpoint
ALTER TABLE game_coop_rewards RENAME TO game_coop_rewards_previous;
--> statement-breakpoint
CREATE TABLE game_coop_rewards (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES game_saves(user_id) ON DELETE CASCADE,
  role_id INTEGER NOT NULL CHECK (role_id > 0),
  stage_id INTEGER NOT NULL CHECK (stage_id > 0),
  day TEXT NOT NULL,
  party_id TEXT NOT NULL,
  reward_json TEXT NOT NULL CHECK (json_valid(reward_json)),
  granted_at INTEGER NOT NULL,
  claimed_at INTEGER,
  choice INTEGER,
  save_revision INTEGER,
  grant_key TEXT,
  CHECK (grant_key IS NOT NULL OR stage_id IN (2594, 2597, 2606))
);
--> statement-breakpoint
CREATE UNIQUE INDEX game_hero_reward_daily
ON game_coop_rewards (user_id, role_id, stage_id, day) WHERE grant_key IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX game_dungeon_reward_once
ON game_coop_rewards (user_id, role_id, grant_key) WHERE grant_key IS NOT NULL;
--> statement-breakpoint
INSERT INTO game_coop_rewards (id, user_id, role_id, stage_id, day, party_id, reward_json, granted_at, claimed_at, choice, save_revision)
SELECT id, user_id, role_id, stage_id, day, party_id, reward_json, granted_at, claimed_at, choice, save_revision
FROM game_coop_rewards_previous;
--> statement-breakpoint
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
INSERT INTO game_native_mail SELECT * FROM game_native_mail_previous;
--> statement-breakpoint
UPDATE sqlite_sequence SET seq = MAX(seq, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'game_native_mail_previous'), 0))
WHERE name = 'game_native_mail';
--> statement-breakpoint
DROP TABLE game_native_mail_previous;
--> statement-breakpoint
DROP TABLE game_coop_rewards_previous;
--> statement-breakpoint
CREATE INDEX game_native_mail_inbox ON game_native_mail(user_id, role_id, created_at DESC, id DESC)
WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE TRIGGER deliver_coop_reward_mail AFTER INSERT ON game_coop_rewards
WHEN NEW.claimed_at IS NULL
BEGIN
  INSERT INTO game_native_mail (user_id, role_id, kind, reward_id, sender_name, content, created_at)
  VALUES (NEW.user_id, NEW.role_id, 8, NEW.id, 'Hệ thống',
    COALESCE(json_extract(NEW.reward_json, '$.name'), 'Phần thưởng vượt ải tổ đội.'), NEW.granted_at);
END;
