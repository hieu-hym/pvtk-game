CREATE TABLE game_inventory_receipts (
  user_id TEXT NOT NULL REFERENCES game_saves(user_id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK (revision > 0),
  role_id INTEGER NOT NULL CHECK (role_id > 0),
  items_json TEXT NOT NULL,
  PRIMARY KEY (user_id, revision)
);
