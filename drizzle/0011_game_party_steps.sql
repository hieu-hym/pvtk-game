ALTER TABLE game_parties ADD COLUMN follow_steps TEXT NOT NULL DEFAULT '[]';
--> statement-breakpoint
ALTER TABLE game_parties ADD COLUMN follow_sequence INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE game_parties ADD COLUMN follow_epoch INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE game_party_members ADD COLUMN follow_sequence INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
-- Chỉ giữ tám điểm mà trưởng đội thực sự đã rời khi đang dẫn người khác.
CREATE TRIGGER remember_party_leader_step AFTER UPDATE OF map_id, x, y ON game_players
WHEN NEW.map_id <> OLD.map_id OR NEW.x <> OLD.x OR NEW.y <> OLD.y
BEGIN
  UPDATE game_parties SET follow_sequence = follow_sequence + 1,
    follow_steps = json_insert(
      CASE WHEN json_array_length(follow_steps) >= 8 THEN json_remove(follow_steps, '$[0]') ELSE follow_steps END,
      '$[#]', json_array(follow_sequence + 1, OLD.map_id, OLD.x, OLD.y,
        CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)))
  WHERE leader_id = NEW.id AND EXISTS (SELECT 1 FROM game_party_members member
    WHERE member.party_id = game_parties.id AND member.player_id <> NEW.id);
END;
--> statement-breakpoint
-- Không cho đi ngược về một điểm cũ sau khi đội viên đã theo kịp.
CREATE TRIGGER consume_party_leader_step AFTER UPDATE OF map_id, x, y ON game_players
WHEN NEW.map_id <> OLD.map_id OR NEW.x <> OLD.x OR NEW.y <> OLD.y
BEGIN
  UPDATE game_party_members SET follow_sequence = max(follow_sequence, coalesce((
    SELECT CASE WHEN leader.map_id = NEW.map_id AND abs(leader.x - NEW.x) <= 1 AND abs(leader.y - NEW.y) <= 1
      THEN party.follow_sequence + 1 ELSE (SELECT max(json_extract(step.value, '$[0]')) FROM json_each(party.follow_steps) step
        WHERE json_extract(step.value, '$[1]') = NEW.map_id AND abs(json_extract(step.value, '$[2]') - NEW.x) <= 1
          AND abs(json_extract(step.value, '$[3]') - NEW.y) <= 1) END
    FROM game_parties party JOIN game_players leader ON party.leader_id = leader.id
    WHERE party.id = game_party_members.party_id AND leader.id <> NEW.id
  ), 0)) WHERE player_id = NEW.id AND EXISTS (SELECT 1 FROM game_parties p
    WHERE p.id = game_party_members.party_id AND p.leader_id <> NEW.id);
END;
--> statement-breakpoint
CREATE TRIGGER start_member_follow_steps AFTER INSERT ON game_party_members
BEGIN
  UPDATE game_party_members SET follow_sequence = (SELECT follow_sequence FROM game_parties WHERE id = NEW.party_id)
  WHERE player_id = NEW.player_id AND EXISTS (SELECT 1 FROM game_parties WHERE id = NEW.party_id AND follow_sequence > 0);
END;
--> statement-breakpoint
CREATE TRIGGER reset_party_leader_steps AFTER UPDATE OF leader_id ON game_parties
WHEN OLD.leader_id <> NEW.leader_id
BEGIN
  UPDATE game_parties SET follow_steps = '[]', follow_sequence = follow_sequence + 1,
    follow_epoch = max(follow_epoch + 1, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER))
  WHERE id = NEW.id;
END;
