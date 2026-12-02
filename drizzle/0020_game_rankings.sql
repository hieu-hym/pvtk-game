CREATE TABLE game_ranking_accounts (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES game_saves(user_id) ON DELETE CASCADE,
  source_revision INTEGER NOT NULL,
  checked_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE game_role_rankings (
  user_id TEXT NOT NULL REFERENCES game_saves(user_id) ON DELETE CASCADE,
  role_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  sex INTEGER NOT NULL,
  job INTEGER NOT NULL,
  race INTEGER NOT NULL,
  vip INTEGER NOT NULL,
  pierce INTEGER NOT NULL,
  slash INTEGER NOT NULL,
  hp INTEGER NOT NULL,
  magic INTEGER NOT NULL,
  combat INTEGER NOT NULL,
  challenge INTEGER NOT NULL,
  losses INTEGER NOT NULL,
  PRIMARY KEY(user_id,role_id)
);
