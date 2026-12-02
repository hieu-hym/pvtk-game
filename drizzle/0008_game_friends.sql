CREATE TABLE game_friend_links (
  id TEXT PRIMARY KEY NOT NULL,
  player_low TEXT NOT NULL REFERENCES game_players(id) ON DELETE CASCADE,
  player_high TEXT NOT NULL REFERENCES game_players(id) ON DELETE CASCADE,
  requested_by TEXT NOT NULL,
  requested_at INTEGER NOT NULL,
  accepted_at INTEGER,
  UNIQUE (player_low, player_high),
  CHECK (player_low < player_high),
  CHECK (requested_by IN (player_low, player_high))
);
--> statement-breakpoint
CREATE INDEX game_friend_links_high ON game_friend_links (player_high, player_low);
--> statement-breakpoint
CREATE INDEX game_friend_links_outgoing ON game_friend_links (requested_by) WHERE accepted_at IS NULL;
--> statement-breakpoint
CREATE TRIGGER remove_deleted_character_friend_links
AFTER UPDATE OF save_json ON game_saves
WHEN json_array_length(NEW.save_json, '$.characters') < json_array_length(OLD.save_json, '$.characters')
BEGIN
  DELETE FROM game_friend_links
  WHERE player_low IN (
    SELECT player.id FROM game_players player WHERE player.user_id = NEW.user_id
    AND NOT EXISTS (SELECT 1 FROM json_each(NEW.save_json, '$.characters') role
      WHERE json_extract(role.value, '$.id') = player.role_id)
  ) OR player_high IN (
    SELECT player.id FROM game_players player WHERE player.user_id = NEW.user_id
    AND NOT EXISTS (SELECT 1 FROM json_each(NEW.save_json, '$.characters') role
      WHERE json_extract(role.value, '$.id') = player.role_id)
  );
END;
