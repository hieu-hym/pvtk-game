CREATE TABLE game_coop_rewards (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES game_saves(user_id) ON DELETE CASCADE,
  role_id INTEGER NOT NULL CHECK (role_id > 0),
  stage_id INTEGER NOT NULL CHECK (stage_id IN (2594, 2597, 2606)),
  day TEXT NOT NULL,
  party_id TEXT NOT NULL,
  reward_json TEXT NOT NULL CHECK (json_valid(reward_json)),
  granted_at INTEGER NOT NULL,
  claimed_at INTEGER,
  choice INTEGER,
  save_revision INTEGER,
  UNIQUE (user_id, role_id, stage_id, day)
);
