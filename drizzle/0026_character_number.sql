-- Giữ mã công khai đã cấp và lưu riêng để mã không phụ thuộc ROWID.
ALTER TABLE game_players ADD COLUMN character_no INTEGER;
--> statement-breakpoint
UPDATE game_players SET character_no = rowid;
--> statement-breakpoint
CREATE UNIQUE INDEX game_players_character_no ON game_players(character_no);
--> statement-breakpoint
CREATE TABLE game_character_sequence (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  last_no INTEGER NOT NULL CHECK (last_no BETWEEN 0 AND 399999999)
);
--> statement-breakpoint
INSERT INTO game_character_sequence SELECT 1, COALESCE(MAX(character_no),0) FROM game_players;
--> statement-breakpoint
CREATE TRIGGER game_players_assign_character_no AFTER INSERT ON game_players
BEGIN
  UPDATE game_character_sequence SET last_no = last_no + 1 WHERE singleton = 1;
  UPDATE game_players SET character_no = (SELECT last_no FROM game_character_sequence WHERE singleton = 1)
    WHERE id = NEW.id;
END;
