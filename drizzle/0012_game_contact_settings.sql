CREATE TABLE game_contact_settings (
  owner_id TEXT NOT NULL REFERENCES game_players(id) ON DELETE CASCADE,
  peer_id TEXT NOT NULL REFERENCES game_players(id) ON DELETE CASCADE,
  blocked INTEGER NOT NULL DEFAULT 0 CHECK(blocked IN (0, 1)),
  remark TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (owner_id, peer_id),
  CHECK(owner_id <> peer_id)
);
--> statement-breakpoint
CREATE TRIGGER clear_removed_friend_remark AFTER DELETE ON game_friend_links
BEGIN
  UPDATE game_contact_settings SET remark = '' WHERE (owner_id = OLD.player_low AND peer_id = OLD.player_high)
    OR (owner_id = OLD.player_high AND peer_id = OLD.player_low);
  DELETE FROM game_contact_settings WHERE blocked = 0 AND remark = '' AND (
    (owner_id = OLD.player_low AND peer_id = OLD.player_high) OR (owner_id = OLD.player_high AND peer_id = OLD.player_low));
END;
