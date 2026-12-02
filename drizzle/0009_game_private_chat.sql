CREATE TABLE game_private_chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sender_id TEXT NOT NULL REFERENCES game_players(id) ON DELETE CASCADE,
  recipient_id TEXT NOT NULL REFERENCES game_players(id) ON DELETE CASCADE,
  nonce TEXT NOT NULL,
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 120),
  sent_at INTEGER NOT NULL,
  UNIQUE(sender_id, nonce),
  CHECK (sender_id <> recipient_id)
);
--> statement-breakpoint
CREATE INDEX game_private_chat_inbox ON game_private_chat_messages (recipient_id, id);
--> statement-breakpoint
CREATE INDEX game_private_chat_outbox ON game_private_chat_messages (sender_id, id);
--> statement-breakpoint
CREATE INDEX game_private_chat_pair ON game_private_chat_messages (sender_id, recipient_id, sent_at);
--> statement-breakpoint
CREATE INDEX game_private_chat_sender_time ON game_private_chat_messages (sender_id, sent_at DESC);
--> statement-breakpoint
CREATE INDEX game_private_chat_retention ON game_private_chat_messages (sent_at);
--> statement-breakpoint
CREATE TRIGGER remove_deleted_character_private_chat
AFTER UPDATE OF save_json ON game_saves
WHEN json_array_length(NEW.save_json, '$.characters') < json_array_length(OLD.save_json, '$.characters')
BEGIN
  DELETE FROM game_private_chat_messages
  WHERE sender_id IN (
    SELECT player.id FROM game_players player WHERE player.user_id = NEW.user_id
    AND NOT EXISTS (SELECT 1 FROM json_each(NEW.save_json, '$.characters') role
      WHERE json_extract(role.value, '$.id') = player.role_id)
  ) OR recipient_id IN (
    SELECT player.id FROM game_players player WHERE player.user_id = NEW.user_id
    AND NOT EXISTS (SELECT 1 FROM json_each(NEW.save_json, '$.characters') role
      WHERE json_extract(role.value, '$.id') = player.role_id)
  );
END;
