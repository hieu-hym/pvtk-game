CREATE TABLE game_saves (
  user_id TEXT PRIMARY KEY NOT NULL,
  revision INTEGER NOT NULL CHECK (revision >= 1),
  save_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
