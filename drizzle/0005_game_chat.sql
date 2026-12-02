CREATE TABLE game_chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sender_id TEXT NOT NULL REFERENCES game_players(id) ON DELETE CASCADE,
  nonce TEXT NOT NULL,
  channel INTEGER NOT NULL CHECK (channel IN (1, 2, 4)),
  room TEXT NOT NULL,
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 120),
  sent_at INTEGER NOT NULL,
  UNIQUE(sender_id, nonce)
);
--> statement-breakpoint
CREATE INDEX game_chat_scope ON game_chat_messages (channel, room, id);
--> statement-breakpoint
CREATE INDEX game_chat_recent_sender ON game_chat_messages (sender_id, sent_at DESC);
--> statement-breakpoint
CREATE INDEX game_chat_retention ON game_chat_messages (sent_at);
