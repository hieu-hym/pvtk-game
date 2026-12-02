-- Chỉ thu hồi Lưu Thái đỏ (9300004) và quạt đỏ (9300016).
CREATE TABLE game_item_recalls (
  generation TEXT NOT NULL, item_id INTEGER NOT NULL,
  matched_entries INTEGER NOT NULL, affected_saves INTEGER NOT NULL,
  remaining_entries INTEGER NOT NULL DEFAULT -1, completed_at INTEGER,
  PRIMARY KEY (generation,item_id)
);
--> statement-breakpoint
INSERT INTO game_item_recalls (generation,item_id,matched_entries,affected_saves)
SELECT 'red-sword-fan-20261125-v85', wanted.id, COUNT(j.atom), COUNT(DISTINCT s.user_id)
FROM (SELECT 9300004 AS id UNION ALL SELECT 9300016) wanted
LEFT JOIN game_saves s ON EXISTS (SELECT 1 FROM json_tree(s.save_json) j WHERE (j.fullkey LIKE '$.characters[%].%' OR j.fullkey LIKE '$.deletedCharacters[%].%') AND (j.key = 'itemId' OR (j.key = 'id' AND (j.fullkey LIKE '$.characters[%].pendingLoot[%].id' OR j.fullkey LIKE '$.deletedCharacters[%].pendingLoot[%].id'))) AND j.atom=wanted.id)
LEFT JOIN json_tree(s.save_json) j ON (j.fullkey LIKE '$.characters[%].%' OR j.fullkey LIKE '$.deletedCharacters[%].%') AND (j.key = 'itemId' OR (j.key = 'id' AND (j.fullkey LIKE '$.characters[%].pendingLoot[%].id' OR j.fullkey LIKE '$.deletedCharacters[%].pendingLoot[%].id'))) AND j.atom=wanted.id
GROUP BY wanted.id;
--> statement-breakpoint
WITH RECURSIVE
paths AS MATERIALIZED (
 SELECT DISTINCT s.user_id, CASE WHEN j.key='illusionItemId' THEN j.fullkey ELSE j.path END AS path
 FROM game_saves s, json_tree(s.save_json) j WHERE (j.fullkey LIKE '$.characters[%].%' OR j.fullkey LIKE '$.deletedCharacters[%].%') AND j.atom IN (9300004,9300016) AND (j.key IN ('itemId','illusionItemId') OR (j.key = 'id' AND (j.fullkey LIKE '$.characters[%].pendingLoot[%].id' OR j.fullkey LIKE '$.deletedCharacters[%].pendingLoot[%].id')))
),
ordered AS MATERIALIZED (
 SELECT user_id,path,ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY length(path) DESC,path DESC) AS step FROM paths
),
cleaned(user_id,step,body) AS (
 SELECT s.user_id,0,s.save_json FROM game_saves s WHERE s.user_id IN (SELECT user_id FROM paths)
 UNION ALL
 SELECT c.user_id,t.step,json_remove(c.body,t.path) FROM cleaned c JOIN ordered t ON t.user_id=c.user_id AND t.step=c.step+1
),
finished AS MATERIALIZED (
 SELECT user_id,body FROM cleaned c WHERE NOT EXISTS (SELECT 1 FROM ordered t WHERE t.user_id=c.user_id AND t.step=c.step+1)
)
UPDATE game_saves SET save_json=f.body,revision=revision+1,updated_at=CAST(strftime('%s','now') AS INTEGER)*1000
FROM finished f WHERE game_saves.user_id=f.user_id;
--> statement-breakpoint
UPDATE game_item_recalls SET remaining_entries=(
 SELECT COUNT(*) FROM game_saves s,json_tree(s.save_json) j WHERE (j.fullkey LIKE '$.characters[%].%' OR j.fullkey LIKE '$.deletedCharacters[%].%') AND (j.key = 'itemId' OR (j.key = 'id' AND (j.fullkey LIKE '$.characters[%].pendingLoot[%].id' OR j.fullkey LIKE '$.deletedCharacters[%].pendingLoot[%].id'))) AND j.atom=game_item_recalls.item_id
),completed_at=CAST(strftime('%s','now') AS INTEGER)*1000
WHERE generation='red-sword-fan-20261125-v85';
