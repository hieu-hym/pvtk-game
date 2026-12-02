CREATE TABLE game_admin_announcement_deletions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  announcement_id INTEGER NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX game_admin_announcement_deletions_age ON game_admin_announcement_deletions(created_at);
