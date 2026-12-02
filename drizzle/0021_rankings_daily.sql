CREATE TABLE game_ranking_refresh (
  id INTEGER PRIMARY KEY CHECK(id=1),
  next_at INTEGER NOT NULL DEFAULT 0,
  pending INTEGER NOT NULL DEFAULT 1,
  started_at INTEGER NOT NULL DEFAULT 0,
  completed_at INTEGER NOT NULL DEFAULT 0,
  cursor TEXT NOT NULL DEFAULT ''
);
--> statement-breakpoint
INSERT INTO game_ranking_refresh(id) VALUES(1);
--> statement-breakpoint
CREATE TABLE game_ranking_stage (
  user_id TEXT NOT NULL,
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

--> statement-breakpoint
CREATE INDEX game_rankings_pierce ON game_role_rankings(pierce DESC,user_id,role_id);

--> statement-breakpoint
CREATE INDEX game_rankings_slash ON game_role_rankings(slash DESC,user_id,role_id);

--> statement-breakpoint
CREATE INDEX game_rankings_hp ON game_role_rankings(hp DESC,user_id,role_id);

--> statement-breakpoint
CREATE INDEX game_rankings_magic ON game_role_rankings(magic DESC,user_id,role_id);

--> statement-breakpoint
CREATE INDEX game_rankings_combat ON game_role_rankings(combat DESC,user_id,role_id);

--> statement-breakpoint
CREATE INDEX game_rankings_challenge ON game_role_rankings(challenge DESC,losses ASC,user_id,role_id);
