CREATE TABLE game_server_resets (
  generation TEXT PRIMARY KEY NOT NULL,
  claim TEXT NOT NULL,
  completed_at INTEGER NOT NULL,
  save_count INTEGER NOT NULL,
  player_count INTEGER NOT NULL
);
