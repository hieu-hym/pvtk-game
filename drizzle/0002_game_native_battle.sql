CREATE TABLE game_battle_matches (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'finished', 'rejected', 'cancelled')),
  revision INTEGER NOT NULL CHECK (revision > 0),
  state_json TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE game_battle_members (
  match_id TEXT NOT NULL REFERENCES game_battle_matches(id) ON DELETE CASCADE,
  player_id TEXT NOT NULL REFERENCES game_players(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  PRIMARY KEY (match_id, player_id),
  UNIQUE (match_id, user_id)
);
--> statement-breakpoint
CREATE INDEX game_battle_members_user ON game_battle_members(user_id, match_id);
--> statement-breakpoint
CREATE INDEX game_battle_matches_expiry ON game_battle_matches(expires_at);
--> statement-breakpoint
CREATE TABLE game_battle_rounds (
  match_id TEXT NOT NULL REFERENCES game_battle_matches(id) ON DELETE CASCADE,
  sequence INTEGER NOT NULL CHECK (sequence > 1),
  payload_json TEXT NOT NULL,
  PRIMARY KEY (match_id, sequence)
);
--> statement-breakpoint
CREATE TABLE game_coop_runs (
  party_id TEXT NOT NULL REFERENCES game_parties(id) ON DELETE CASCADE,
  stage_id INTEGER NOT NULL CHECK (stage_id > 0),
  revision INTEGER NOT NULL CHECK (revision > 0),
  progress_json TEXT NOT NULL,
  PRIMARY KEY (party_id, stage_id)
);
