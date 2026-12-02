-- Chỉ gỡ kỹ năng Bạo Tẩu của pet, giữ nguyên pet và trang bị.
CREATE TABLE game_pet_skill_removal_audit (source TEXT PRIMARY KEY, affected_rows INTEGER NOT NULL, remaining_pets INTEGER NOT NULL DEFAULT -1);
--> statement-breakpoint
INSERT INTO game_pet_skill_removal_audit(source,affected_rows)
SELECT 'saves',COUNT(DISTINCT id) FROM (SELECT t.rowid AS id, p.fullkey AS path, p.value AS pet FROM game_saves t,json_tree(t.save_json) p
  WHERE p.key='pet' AND p.type='object' AND (json_type(p.value,'$.initiativeSkill') IN ('integer','text') AND json_extract(p.value,'$.initiativeSkill') IN (6074,6075,'6074','6075') OR EXISTS(SELECT 1 FROM json_each(p.value,'$.skills') s WHERE CASE WHEN s.type='object' THEN json_extract(s.value,'$.id') END IN (6074,6075,'6074','6075')) OR EXISTS(SELECT 1 FROM json_each(p.value,'$.innateSkillList') s WHERE CASE WHEN s.type='object' THEN json_extract(s.value,'$.id') END IN (6074,6075,'6074','6075')) OR EXISTS(SELECT 1 FROM json_each(p.value,'$.reservePetSkills') s WHERE CASE WHEN s.type='object' THEN json_extract(s.value,'$.id') END IN (6074,6075,'6074','6075')) OR EXISTS(SELECT 1 FROM json_each(p.value,'$.autoSkills') s WHERE s.atom IN (6074,6075,'6074','6075'))));
--> statement-breakpoint
WITH RECURSIVE pets AS MATERIALIZED (SELECT t.rowid AS id, p.fullkey AS path, p.value AS pet FROM game_saves t,json_tree(t.save_json) p
  WHERE p.key='pet' AND p.type='object' AND (json_type(p.value,'$.initiativeSkill') IN ('integer','text') AND json_extract(p.value,'$.initiativeSkill') IN (6074,6075,'6074','6075') OR EXISTS(SELECT 1 FROM json_each(p.value,'$.skills') s WHERE CASE WHEN s.type='object' THEN json_extract(s.value,'$.id') END IN (6074,6075,'6074','6075')) OR EXISTS(SELECT 1 FROM json_each(p.value,'$.innateSkillList') s WHERE CASE WHEN s.type='object' THEN json_extract(s.value,'$.id') END IN (6074,6075,'6074','6075')) OR EXISTS(SELECT 1 FROM json_each(p.value,'$.reservePetSkills') s WHERE CASE WHEN s.type='object' THEN json_extract(s.value,'$.id') END IN (6074,6075,'6074','6075')) OR EXISTS(SELECT 1 FROM json_each(p.value,'$.autoSkills') s WHERE s.atom IN (6074,6075,'6074','6075')))),
patches(id,path,replacement) AS (SELECT id, path||'.skills', (SELECT json_group_array(json(value)) FROM (SELECT value FROM json_each(pet,'$.skills')
    WHERE type='object' AND COALESCE(json_extract(value,'$.id') NOT IN (6074,6075,'6074','6075'),1) ORDER BY key))
    FROM pets WHERE json_type(pet,'$.skills')='array'
 UNION ALL SELECT id, path||'.innateSkillList', (SELECT json_group_array(json(value)) FROM (SELECT value FROM json_each(pet,'$.innateSkillList')
    WHERE type='object' AND COALESCE(json_extract(value,'$.id') NOT IN (6074,6075,'6074','6075'),1) ORDER BY key))
    FROM pets WHERE json_type(pet,'$.innateSkillList')='array'
 UNION ALL SELECT id, path||'.reservePetSkills', (SELECT json_group_array(json(value)) FROM (SELECT value FROM json_each(pet,'$.reservePetSkills')
    WHERE type='object' AND COALESCE(json_extract(value,'$.id') NOT IN (6074,6075,'6074','6075'),1) ORDER BY key))
    FROM pets WHERE json_type(pet,'$.reservePetSkills')='array'
 UNION ALL SELECT id, path||'.autoSkills', (SELECT json_group_array(CASE WHEN atom IN (6074,6075,'6074','6075') THEN 0 ELSE atom END) FROM (SELECT atom FROM json_each(pet,'$.autoSkills') ORDER BY key))
    FROM pets WHERE json_type(pet,'$.autoSkills')='array'
 UNION ALL SELECT id, path||'.initiativeSkill' AS path, '-1' AS replacement FROM pets WHERE json_extract(pet,'$.initiativeSkill') IN (6074,6075,'6074','6075')),
ordered AS MATERIALIZED (
  SELECT *,ROW_NUMBER() OVER(PARTITION BY id ORDER BY path) AS n FROM patches
), rewritten(id,n,body) AS (
  SELECT rowid,0,save_json FROM game_saves WHERE rowid IN(SELECT id FROM ordered)
  UNION ALL
  SELECT r.id, p.n,json_set(r.body,p.path,json(p.replacement))
  FROM rewritten r JOIN ordered p ON p.id=r.id AND p.n=r.n+1
)
UPDATE game_saves SET save_json=r.body,revision=revision+1,updated_at=CAST(strftime('%s','now') AS INTEGER)*1000
FROM rewritten r WHERE game_saves.rowid=r.id AND NOT EXISTS(SELECT 1 FROM ordered WHERE id=r.id AND n=r.n+1);
--> statement-breakpoint
UPDATE game_pet_skill_removal_audit SET remaining_pets=(SELECT COUNT(*) FROM (SELECT t.rowid AS id, p.fullkey AS path, p.value AS pet FROM game_saves t,json_tree(t.save_json) p
  WHERE p.key='pet' AND p.type='object' AND (json_type(p.value,'$.initiativeSkill') IN ('integer','text') AND json_extract(p.value,'$.initiativeSkill') IN (6074,6075,'6074','6075') OR EXISTS(SELECT 1 FROM json_each(p.value,'$.skills') s WHERE CASE WHEN s.type='object' THEN json_extract(s.value,'$.id') END IN (6074,6075,'6074','6075')) OR EXISTS(SELECT 1 FROM json_each(p.value,'$.innateSkillList') s WHERE CASE WHEN s.type='object' THEN json_extract(s.value,'$.id') END IN (6074,6075,'6074','6075')) OR EXISTS(SELECT 1 FROM json_each(p.value,'$.reservePetSkills') s WHERE CASE WHEN s.type='object' THEN json_extract(s.value,'$.id') END IN (6074,6075,'6074','6075')) OR EXISTS(SELECT 1 FROM json_each(p.value,'$.autoSkills') s WHERE s.atom IN (6074,6075,'6074','6075'))))) WHERE source='saves';
--> statement-breakpoint
INSERT INTO game_pet_skill_removal_audit(source,affected_rows)
SELECT 'mail',COUNT(DISTINCT id) FROM (SELECT t.rowid AS id, p.fullkey AS path, p.value AS pet FROM game_native_mail t,json_tree(t.attachments_json) p
  WHERE p.key='pet' AND p.type='object' AND (json_type(p.value,'$.initiativeSkill') IN ('integer','text') AND json_extract(p.value,'$.initiativeSkill') IN (6074,6075,'6074','6075') OR EXISTS(SELECT 1 FROM json_each(p.value,'$.skills') s WHERE CASE WHEN s.type='object' THEN json_extract(s.value,'$.id') END IN (6074,6075,'6074','6075')) OR EXISTS(SELECT 1 FROM json_each(p.value,'$.innateSkillList') s WHERE CASE WHEN s.type='object' THEN json_extract(s.value,'$.id') END IN (6074,6075,'6074','6075')) OR EXISTS(SELECT 1 FROM json_each(p.value,'$.reservePetSkills') s WHERE CASE WHEN s.type='object' THEN json_extract(s.value,'$.id') END IN (6074,6075,'6074','6075')) OR EXISTS(SELECT 1 FROM json_each(p.value,'$.autoSkills') s WHERE s.atom IN (6074,6075,'6074','6075'))));
--> statement-breakpoint
WITH RECURSIVE pets AS MATERIALIZED (SELECT t.rowid AS id, p.fullkey AS path, p.value AS pet FROM game_native_mail t,json_tree(t.attachments_json) p
  WHERE p.key='pet' AND p.type='object' AND (json_type(p.value,'$.initiativeSkill') IN ('integer','text') AND json_extract(p.value,'$.initiativeSkill') IN (6074,6075,'6074','6075') OR EXISTS(SELECT 1 FROM json_each(p.value,'$.skills') s WHERE CASE WHEN s.type='object' THEN json_extract(s.value,'$.id') END IN (6074,6075,'6074','6075')) OR EXISTS(SELECT 1 FROM json_each(p.value,'$.innateSkillList') s WHERE CASE WHEN s.type='object' THEN json_extract(s.value,'$.id') END IN (6074,6075,'6074','6075')) OR EXISTS(SELECT 1 FROM json_each(p.value,'$.reservePetSkills') s WHERE CASE WHEN s.type='object' THEN json_extract(s.value,'$.id') END IN (6074,6075,'6074','6075')) OR EXISTS(SELECT 1 FROM json_each(p.value,'$.autoSkills') s WHERE s.atom IN (6074,6075,'6074','6075')))),
patches(id,path,replacement) AS (SELECT id, path||'.skills', (SELECT json_group_array(json(value)) FROM (SELECT value FROM json_each(pet,'$.skills')
    WHERE type='object' AND COALESCE(json_extract(value,'$.id') NOT IN (6074,6075,'6074','6075'),1) ORDER BY key))
    FROM pets WHERE json_type(pet,'$.skills')='array'
 UNION ALL SELECT id, path||'.innateSkillList', (SELECT json_group_array(json(value)) FROM (SELECT value FROM json_each(pet,'$.innateSkillList')
    WHERE type='object' AND COALESCE(json_extract(value,'$.id') NOT IN (6074,6075,'6074','6075'),1) ORDER BY key))
    FROM pets WHERE json_type(pet,'$.innateSkillList')='array'
 UNION ALL SELECT id, path||'.reservePetSkills', (SELECT json_group_array(json(value)) FROM (SELECT value FROM json_each(pet,'$.reservePetSkills')
    WHERE type='object' AND COALESCE(json_extract(value,'$.id') NOT IN (6074,6075,'6074','6075'),1) ORDER BY key))
    FROM pets WHERE json_type(pet,'$.reservePetSkills')='array'
 UNION ALL SELECT id, path||'.autoSkills', (SELECT json_group_array(CASE WHEN atom IN (6074,6075,'6074','6075') THEN 0 ELSE atom END) FROM (SELECT atom FROM json_each(pet,'$.autoSkills') ORDER BY key))
    FROM pets WHERE json_type(pet,'$.autoSkills')='array'
 UNION ALL SELECT id, path||'.initiativeSkill' AS path, '-1' AS replacement FROM pets WHERE json_extract(pet,'$.initiativeSkill') IN (6074,6075,'6074','6075')),
ordered AS MATERIALIZED (
  SELECT *,ROW_NUMBER() OVER(PARTITION BY id ORDER BY path) AS n FROM patches
), rewritten(id,n,body) AS (
  SELECT rowid,0,attachments_json FROM game_native_mail WHERE rowid IN(SELECT id FROM ordered)
  UNION ALL
  SELECT r.id, p.n,json_set(r.body,p.path,json(p.replacement))
  FROM rewritten r JOIN ordered p ON p.id=r.id AND p.n=r.n+1
)
UPDATE game_native_mail SET attachments_json=r.body
FROM rewritten r WHERE game_native_mail.rowid=r.id AND NOT EXISTS(SELECT 1 FROM ordered WHERE id=r.id AND n=r.n+1);
--> statement-breakpoint
UPDATE game_pet_skill_removal_audit SET remaining_pets=(SELECT COUNT(*) FROM (SELECT t.rowid AS id, p.fullkey AS path, p.value AS pet FROM game_native_mail t,json_tree(t.attachments_json) p
  WHERE p.key='pet' AND p.type='object' AND (json_type(p.value,'$.initiativeSkill') IN ('integer','text') AND json_extract(p.value,'$.initiativeSkill') IN (6074,6075,'6074','6075') OR EXISTS(SELECT 1 FROM json_each(p.value,'$.skills') s WHERE CASE WHEN s.type='object' THEN json_extract(s.value,'$.id') END IN (6074,6075,'6074','6075')) OR EXISTS(SELECT 1 FROM json_each(p.value,'$.innateSkillList') s WHERE CASE WHEN s.type='object' THEN json_extract(s.value,'$.id') END IN (6074,6075,'6074','6075')) OR EXISTS(SELECT 1 FROM json_each(p.value,'$.reservePetSkills') s WHERE CASE WHEN s.type='object' THEN json_extract(s.value,'$.id') END IN (6074,6075,'6074','6075')) OR EXISTS(SELECT 1 FROM json_each(p.value,'$.autoSkills') s WHERE s.atom IN (6074,6075,'6074','6075'))))) WHERE source='mail';
--> statement-breakpoint
INSERT INTO game_pet_skill_removal_audit(source,affected_rows)
SELECT 'receipts',COUNT(DISTINCT id) FROM (SELECT t.rowid AS id, p.fullkey AS path, p.value AS pet FROM game_inventory_receipts t,json_tree(t.items_json) p
  WHERE p.key='pet' AND p.type='object' AND (json_type(p.value,'$.initiativeSkill') IN ('integer','text') AND json_extract(p.value,'$.initiativeSkill') IN (6074,6075,'6074','6075') OR EXISTS(SELECT 1 FROM json_each(p.value,'$.skills') s WHERE CASE WHEN s.type='object' THEN json_extract(s.value,'$.id') END IN (6074,6075,'6074','6075')) OR EXISTS(SELECT 1 FROM json_each(p.value,'$.innateSkillList') s WHERE CASE WHEN s.type='object' THEN json_extract(s.value,'$.id') END IN (6074,6075,'6074','6075')) OR EXISTS(SELECT 1 FROM json_each(p.value,'$.reservePetSkills') s WHERE CASE WHEN s.type='object' THEN json_extract(s.value,'$.id') END IN (6074,6075,'6074','6075')) OR EXISTS(SELECT 1 FROM json_each(p.value,'$.autoSkills') s WHERE s.atom IN (6074,6075,'6074','6075'))));
--> statement-breakpoint
WITH RECURSIVE pets AS MATERIALIZED (SELECT t.rowid AS id, p.fullkey AS path, p.value AS pet FROM game_inventory_receipts t,json_tree(t.items_json) p
  WHERE p.key='pet' AND p.type='object' AND (json_type(p.value,'$.initiativeSkill') IN ('integer','text') AND json_extract(p.value,'$.initiativeSkill') IN (6074,6075,'6074','6075') OR EXISTS(SELECT 1 FROM json_each(p.value,'$.skills') s WHERE CASE WHEN s.type='object' THEN json_extract(s.value,'$.id') END IN (6074,6075,'6074','6075')) OR EXISTS(SELECT 1 FROM json_each(p.value,'$.innateSkillList') s WHERE CASE WHEN s.type='object' THEN json_extract(s.value,'$.id') END IN (6074,6075,'6074','6075')) OR EXISTS(SELECT 1 FROM json_each(p.value,'$.reservePetSkills') s WHERE CASE WHEN s.type='object' THEN json_extract(s.value,'$.id') END IN (6074,6075,'6074','6075')) OR EXISTS(SELECT 1 FROM json_each(p.value,'$.autoSkills') s WHERE s.atom IN (6074,6075,'6074','6075')))),
patches(id,path,replacement) AS (SELECT id, path||'.skills', (SELECT json_group_array(json(value)) FROM (SELECT value FROM json_each(pet,'$.skills')
    WHERE type='object' AND COALESCE(json_extract(value,'$.id') NOT IN (6074,6075,'6074','6075'),1) ORDER BY key))
    FROM pets WHERE json_type(pet,'$.skills')='array'
 UNION ALL SELECT id, path||'.innateSkillList', (SELECT json_group_array(json(value)) FROM (SELECT value FROM json_each(pet,'$.innateSkillList')
    WHERE type='object' AND COALESCE(json_extract(value,'$.id') NOT IN (6074,6075,'6074','6075'),1) ORDER BY key))
    FROM pets WHERE json_type(pet,'$.innateSkillList')='array'
 UNION ALL SELECT id, path||'.reservePetSkills', (SELECT json_group_array(json(value)) FROM (SELECT value FROM json_each(pet,'$.reservePetSkills')
    WHERE type='object' AND COALESCE(json_extract(value,'$.id') NOT IN (6074,6075,'6074','6075'),1) ORDER BY key))
    FROM pets WHERE json_type(pet,'$.reservePetSkills')='array'
 UNION ALL SELECT id, path||'.autoSkills', (SELECT json_group_array(CASE WHEN atom IN (6074,6075,'6074','6075') THEN 0 ELSE atom END) FROM (SELECT atom FROM json_each(pet,'$.autoSkills') ORDER BY key))
    FROM pets WHERE json_type(pet,'$.autoSkills')='array'
 UNION ALL SELECT id, path||'.initiativeSkill' AS path, '-1' AS replacement FROM pets WHERE json_extract(pet,'$.initiativeSkill') IN (6074,6075,'6074','6075')),
ordered AS MATERIALIZED (
  SELECT *,ROW_NUMBER() OVER(PARTITION BY id ORDER BY path) AS n FROM patches
), rewritten(id,n,body) AS (
  SELECT rowid,0,items_json FROM game_inventory_receipts WHERE rowid IN(SELECT id FROM ordered)
  UNION ALL
  SELECT r.id, p.n,json_set(r.body,p.path,json(p.replacement))
  FROM rewritten r JOIN ordered p ON p.id=r.id AND p.n=r.n+1
)
UPDATE game_inventory_receipts SET items_json=r.body
FROM rewritten r WHERE game_inventory_receipts.rowid=r.id AND NOT EXISTS(SELECT 1 FROM ordered WHERE id=r.id AND n=r.n+1);
--> statement-breakpoint
UPDATE game_pet_skill_removal_audit SET remaining_pets=(SELECT COUNT(*) FROM (SELECT t.rowid AS id, p.fullkey AS path, p.value AS pet FROM game_inventory_receipts t,json_tree(t.items_json) p
  WHERE p.key='pet' AND p.type='object' AND (json_type(p.value,'$.initiativeSkill') IN ('integer','text') AND json_extract(p.value,'$.initiativeSkill') IN (6074,6075,'6074','6075') OR EXISTS(SELECT 1 FROM json_each(p.value,'$.skills') s WHERE CASE WHEN s.type='object' THEN json_extract(s.value,'$.id') END IN (6074,6075,'6074','6075')) OR EXISTS(SELECT 1 FROM json_each(p.value,'$.innateSkillList') s WHERE CASE WHEN s.type='object' THEN json_extract(s.value,'$.id') END IN (6074,6075,'6074','6075')) OR EXISTS(SELECT 1 FROM json_each(p.value,'$.reservePetSkills') s WHERE CASE WHEN s.type='object' THEN json_extract(s.value,'$.id') END IN (6074,6075,'6074','6075')) OR EXISTS(SELECT 1 FROM json_each(p.value,'$.autoSkills') s WHERE s.atom IN (6074,6075,'6074','6075'))))) WHERE source='receipts';
