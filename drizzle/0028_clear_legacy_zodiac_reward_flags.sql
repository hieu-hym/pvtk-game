-- Xóa cờ thưởng ứng với mã rương cũ của đúng 12 nhiệm vụ Thập Nhị Cung.
CREATE TABLE game_zodiac_flag_cleanup_audit (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  removed_flags INTEGER NOT NULL,
  affected_saves INTEGER NOT NULL,
  remaining_flags INTEGER NOT NULL DEFAULT -1
);
--> statement-breakpoint
WITH RECURSIVE palace(quest_id, old_box_id) AS (
  VALUES ('1030','1573'), ('1031','1576'), ('1032','1578'), ('1033','1579'),
         ('1034','1581'), ('1035','1586'), ('1036','1587'), ('1037','1591'),
         ('1038','1594'), ('1039','1596'), ('1040','1598'), ('1041','1621')
), paths AS MATERIALIZED (
  SELECT saved.user_id, '$.' || roster.key || substr(role.fullkey,2) || '.quests.active."' || palace.quest_id ||
    '".dungeonBoxesGranted."' || palace.old_box_id || '"' AS path
  FROM game_saves saved, json_each(saved.save_json) roster
  JOIN json_each(CASE WHEN roster.key IN ('characters','deletedCharacters') AND roster.type = 'array' THEN roster.value END) role
  CROSS JOIN palace
  WHERE roster.key IN ('characters','deletedCharacters') AND roster.type = 'array' AND role.type = 'object'
    AND json_type(role.value, '$.quests.active."' || palace.quest_id ||
      '".dungeonBoxesGranted."' || palace.old_box_id || '"') IS NOT NULL
)
INSERT INTO game_zodiac_flag_cleanup_audit(id, removed_flags, affected_saves)
SELECT 1, COUNT(*), COUNT(DISTINCT user_id) FROM paths;
--> statement-breakpoint
WITH RECURSIVE palace(quest_id, old_box_id) AS (
  VALUES ('1030','1573'), ('1031','1576'), ('1032','1578'), ('1033','1579'),
         ('1034','1581'), ('1035','1586'), ('1036','1587'), ('1037','1591'),
         ('1038','1594'), ('1039','1596'), ('1040','1598'), ('1041','1621')
), paths AS MATERIALIZED (
  SELECT saved.user_id, '$.' || roster.key || substr(role.fullkey,2) || '.quests.active."' || palace.quest_id ||
    '".dungeonBoxesGranted."' || palace.old_box_id || '"' AS path
  FROM game_saves saved, json_each(saved.save_json) roster
  JOIN json_each(CASE WHEN roster.key IN ('characters','deletedCharacters') AND roster.type = 'array' THEN roster.value END) role
  CROSS JOIN palace
  WHERE roster.key IN ('characters','deletedCharacters') AND roster.type = 'array' AND role.type = 'object'
    AND json_type(role.value, '$.quests.active."' || palace.quest_id ||
      '".dungeonBoxesGranted."' || palace.old_box_id || '"') IS NOT NULL
), ordered AS MATERIALIZED (
  SELECT user_id, path, row_number() OVER (PARTITION BY user_id ORDER BY path) AS step,
    count(*) OVER (PARTITION BY user_id) AS total FROM paths
), cleaned(user_id, step, total, body) AS (
  SELECT saved.user_id, 0, ordered.total, saved.save_json
  FROM game_saves saved JOIN ordered ON ordered.user_id = saved.user_id AND ordered.step = 1
  UNION ALL
  SELECT cleaned.user_id, ordered.step, cleaned.total, json_remove(cleaned.body, ordered.path)
  FROM cleaned JOIN ordered ON ordered.user_id = cleaned.user_id AND ordered.step = cleaned.step + 1
)
UPDATE game_saves
SET save_json = cleaned.body, revision = revision + 1, updated_at = max(updated_at, CAST(strftime('%s','now') AS INTEGER)*1000)
FROM cleaned
WHERE game_saves.user_id = cleaned.user_id AND cleaned.step = cleaned.total;
--> statement-breakpoint
WITH RECURSIVE palace(quest_id, old_box_id) AS (
  VALUES ('1030','1573'), ('1031','1576'), ('1032','1578'), ('1033','1579'),
         ('1034','1581'), ('1035','1586'), ('1036','1587'), ('1037','1591'),
         ('1038','1594'), ('1039','1596'), ('1040','1598'), ('1041','1621')
), paths AS MATERIALIZED (
  SELECT saved.user_id, '$.' || roster.key || substr(role.fullkey,2) || '.quests.active."' || palace.quest_id ||
    '".dungeonBoxesGranted."' || palace.old_box_id || '"' AS path
  FROM game_saves saved, json_each(saved.save_json) roster
  JOIN json_each(CASE WHEN roster.key IN ('characters','deletedCharacters') AND roster.type = 'array' THEN roster.value END) role
  CROSS JOIN palace
  WHERE roster.key IN ('characters','deletedCharacters') AND roster.type = 'array' AND role.type = 'object'
    AND json_type(role.value, '$.quests.active."' || palace.quest_id ||
      '".dungeonBoxesGranted."' || palace.old_box_id || '"') IS NOT NULL
)
UPDATE game_zodiac_flag_cleanup_audit SET remaining_flags = (SELECT COUNT(*) FROM paths) WHERE id = 1;
