-- Tiến độ vượt ải thuộc quân đoàn của nhân vật, độc lập tổ đội người chơi cũ.
CREATE TABLE game_legion_runs (
  party_id TEXT NOT NULL REFERENCES game_players(id) ON DELETE CASCADE,
  stage_id INTEGER NOT NULL CHECK (stage_id > 0),
  revision INTEGER NOT NULL CHECK (revision > 0),
  progress_json TEXT NOT NULL,
  PRIMARY KEY (party_id, stage_id)
);
