CREATE TABLE game_players (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES game_saves(user_id) ON DELETE CASCADE,
  role_id INTEGER NOT NULL CHECK (role_id > 0),
  name TEXT NOT NULL,
  level INTEGER NOT NULL,
  job INTEGER NOT NULL,
  sex INTEGER NOT NULL,
  race INTEGER NOT NULL,
  icon1 TEXT NOT NULL,
  icon2 TEXT NOT NULL,
  icon3 TEXT NOT NULL,
  map_id INTEGER NOT NULL,
  x INTEGER NOT NULL,
  y INTEGER NOT NULL,
  shared_map INTEGER NOT NULL CHECK (shared_map IN (0, 1)),
  seen_at INTEGER NOT NULL,
  last_invite_at INTEGER NOT NULL DEFAULT 0,
  UNIQUE(user_id, role_id)
);
--> statement-breakpoint
CREATE INDEX game_players_map_seen ON game_players (map_id, shared_map, seen_at DESC);
--> statement-breakpoint
CREATE TABLE game_parties (
  id TEXT PRIMARY KEY NOT NULL,
  leader_id TEXT NOT NULL UNIQUE REFERENCES game_players(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE game_party_members (
  player_id TEXT PRIMARY KEY NOT NULL REFERENCES game_players(id) ON DELETE CASCADE,
  party_id TEXT NOT NULL REFERENCES game_parties(id) ON DELETE CASCADE,
  joined_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX game_party_members_group ON game_party_members (party_id, joined_at);
--> statement-breakpoint
CREATE TABLE game_party_invites (
  id TEXT PRIMARY KEY NOT NULL,
  party_id TEXT NOT NULL REFERENCES game_parties(id) ON DELETE CASCADE,
  sender_id TEXT NOT NULL REFERENCES game_players(id) ON DELETE CASCADE,
  recipient_id TEXT NOT NULL REFERENCES game_players(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  UNIQUE(party_id, recipient_id),
  CHECK (sender_id <> recipient_id)
);
--> statement-breakpoint
CREATE INDEX game_party_invites_recipient ON game_party_invites (recipient_id, expires_at);
--> statement-breakpoint
CREATE INDEX game_party_invites_expiry ON game_party_invites (expires_at);
--> statement-breakpoint
CREATE TABLE game_party_maintenance (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  next_at INTEGER NOT NULL
);
--> statement-breakpoint
INSERT INTO game_party_maintenance (id, next_at) VALUES (1, 0);
--> statement-breakpoint
CREATE TRIGGER refresh_online_player_location
AFTER UPDATE OF revision ON game_saves
BEGIN
  -- A saved move immediately changes discovery and invitation scope. Keep the
  -- liveness clock tied to heartbeats, and expire a role removed from its save.
  UPDATE game_players
  SET (map_id, x, y, shared_map, seen_at) = (
    SELECT COALESCE(location.map_id, game_players.map_id),
      COALESCE(location.x, game_players.x), COALESCE(location.y, game_players.y),
      CASE WHEN location.map_id BETWEEN 1 AND 9999 AND location.map_id NOT IN (1000, 3090) THEN 1 ELSE 0 END,
      CASE WHEN location.map_id IS NULL THEN 0 ELSE game_players.seen_at END
    FROM (SELECT 1) seed LEFT JOIN (
      SELECT json_extract(role.value, '$.mapId') AS map_id,
        json_extract(role.value, '$.x') AS x, json_extract(role.value, '$.y') AS y
      FROM json_each(NEW.save_json, '$.characters') role
      WHERE json_extract(role.value, '$.id') = game_players.role_id
      LIMIT 1
    ) location ON typeof(location.map_id) = 'integer' AND location.map_id BETWEEN 1 AND 2147483647
      AND typeof(location.x) = 'integer' AND location.x BETWEEN 0 AND 255
      AND typeof(location.y) = 'integer' AND location.y BETWEEN 0 AND 255
  )
  WHERE user_id = NEW.user_id AND seen_at > 0;
END;
