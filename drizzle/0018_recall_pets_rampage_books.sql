-- Thu hồi pet hiện có, xóa sách Bạo Tẩu 6074/6075, giữ nguyên trứng và vật phẩm khác.
CREATE TABLE game_recalled_pets (
 id INTEGER PRIMARY KEY, generation TEXT NOT NULL, source TEXT NOT NULL,
 user_id TEXT NOT NULL,role_id INTEGER,path TEXT NOT NULL,pet_uid TEXT,pet_json TEXT NOT NULL,
 UNIQUE(generation,source,user_id,path)
);
--> statement-breakpoint
CREATE INDEX game_recalled_pets_uid ON game_recalled_pets(pet_uid);
--> statement-breakpoint
CREATE TABLE game_pet_recall_audit (
 generation TEXT PRIMARY KEY,pet_entries INTEGER NOT NULL,affected_accounts INTEGER NOT NULL,
 book_entries INTEGER NOT NULL,returned_equipment INTEGER NOT NULL DEFAULT 0,
 remaining_pet_entries INTEGER NOT NULL DEFAULT -1,remaining_book_entries INTEGER NOT NULL DEFAULT -1,completed_at INTEGER
);
--> statement-breakpoint
WITH roles AS (SELECT s.user_id,'$.characters['||r.key||']' AS prefix,r.value AS role FROM game_saves s,json_each(s.save_json,'$.characters') r WHERE r.type='object'
 UNION ALL SELECT s.user_id,'$.deletedCharacters['||r.key||']',r.value FROM game_saves s,json_each(s.save_json,'$.deletedCharacters') r WHERE r.type='object')
INSERT INTO game_recalled_pets(generation,source,user_id,role_id,path,pet_uid,pet_json)
SELECT 'pets-and-rampage-20261125-v87','save',r.user_id,json_extract(r.role,'$.id'),r.prefix||substr(j.path,2),
 CAST(json_extract(j.value,'$.uid') AS TEXT),j.value
FROM roles r,json_tree(r.role) j WHERE j.key='pet' AND j.type='object'
 AND json_extract(r.role,j.path||'.itemId') IS NOT NULL;
--> statement-breakpoint
INSERT INTO game_recalled_pets(generation,source,user_id,role_id,path,pet_uid,pet_json)
SELECT 'pets-and-rampage-20261125-v87','mail',m.user_id,m.role_id,CAST(m.id AS TEXT)||':'||a.key,
 CAST(json_extract(a.value,'$.pet.uid') AS TEXT),json_extract(a.value,'$.pet')
FROM game_native_mail m,json_each(m.attachments_json) a
WHERE m.attachments_claimed_at IS NULL AND m.deleted_at IS NULL AND json_type(a.value,'$.pet')='object';
--> statement-breakpoint
WITH roles AS (SELECT s.user_id,'$.characters['||r.key||']' AS prefix,r.value AS role FROM game_saves s,json_each(s.save_json,'$.characters') r WHERE r.type='object'
 UNION ALL SELECT s.user_id,'$.deletedCharacters['||r.key||']',r.value FROM game_saves s,json_each(s.save_json,'$.deletedCharacters') r WHERE r.type='object'), books AS (
 SELECT r.user_id FROM roles r,json_tree(r.role) j WHERE j.type='object' AND (COALESCE(json_extract(j.value,'$.itemId'),json_extract(j.value,'$.id')) BETWEEN 920777472 AND 920777727 OR json_extract(j.value,'$.sealedPetSkill.id') IN (6074,6075) OR (json_extract(j.value,'$.recordedDefinition.type')=31 AND json_extract(j.value,'$.recordedDefinition.power1')=186 AND json_extract(j.value,'$.recordedDefinition.powerValue1') IN (6074,6075)))
 UNION ALL SELECT m.user_id FROM game_native_mail m,json_each(m.attachments_json) a
 WHERE m.attachments_claimed_at IS NULL AND m.deleted_at IS NULL AND (COALESCE(json_extract(a.value,'$.itemId'),json_extract(a.value,'$.id')) BETWEEN 920777472 AND 920777727 OR json_extract(a.value,'$.sealedPetSkill.id') IN (6074,6075) OR (json_extract(a.value,'$.recordedDefinition.type')=31 AND json_extract(a.value,'$.recordedDefinition.power1')=186 AND json_extract(a.value,'$.recordedDefinition.powerValue1') IN (6074,6075)))
)
INSERT INTO game_pet_recall_audit(generation,pet_entries,affected_accounts,book_entries)
SELECT 'pets-and-rampage-20261125-v87',(SELECT COUNT(*) FROM game_recalled_pets),
 (SELECT COUNT(*) FROM (SELECT user_id FROM game_recalled_pets UNION SELECT user_id FROM books)),(SELECT COUNT(*) FROM books);
--> statement-breakpoint
-- Mỗi bộ trang bị của cùng UID chỉ trả một lần, kể cả pet được quầy hàng tham chiếu lại.
WITH gear AS (
 SELECT DISTINCT p.user_id,p.role_id,COALESCE(p.pet_uid,p.source||p.path) AS identity,g.key,g.value
 FROM game_recalled_pets p,json_each(p.pet_json,'$.equipment') g
 WHERE p.role_id>0 AND json_extract(g.value,'$.itemId') IS NOT NULL AND NOT COALESCE((COALESCE(json_extract(g.value,'$.itemId'),json_extract(g.value,'$.id')) BETWEEN 920777472 AND 920777727 OR json_extract(g.value,'$.sealedPetSkill.id') IN (6074,6075) OR (json_extract(g.value,'$.recordedDefinition.type')=31 AND json_extract(g.value,'$.recordedDefinition.power1')=186 AND json_extract(g.value,'$.recordedDefinition.powerValue1') IN (6074,6075))),0)
), numbered AS (
 SELECT *,ROW_NUMBER() OVER(PARTITION BY user_id,role_id ORDER BY identity,key) AS n FROM gear
)
INSERT INTO game_native_mail(user_id,role_id,kind,sender_user_id,sender_role_id,sender_name,content,send_key,created_at,attachments_json)
SELECT user_id,role_id,32,'system-pet-recall',role_id,'Hệ thống',
 'Trang bị được tháo và hoàn trả sau đợt thu hồi pet.','pets-and-rampage-20261125-v87:'||user_id||':'||role_id||':'||CAST((n-1)/3 AS INTEGER),
 CAST(strftime('%s','now') AS INTEGER)*1000,json_group_array(json(value))
FROM numbered GROUP BY user_id,role_id,CAST((n-1)/3 AS INTEGER);
--> statement-breakpoint
UPDATE game_pet_recall_audit SET returned_equipment=(
 SELECT COUNT(*) FROM game_native_mail m,json_each(m.attachments_json) a WHERE m.sender_user_id='system-pet-recall' AND m.send_key LIKE 'pets-and-rampage-20261125-v87:%'
) WHERE generation='pets-and-rampage-20261125-v87';
--> statement-breakpoint
WITH RECURSIVE roles AS (SELECT s.user_id,'$.characters['||r.key||']' AS prefix,r.value AS role FROM game_saves s,json_each(s.save_json,'$.characters') r WHERE r.type='object'
 UNION ALL SELECT s.user_id,'$.deletedCharacters['||r.key||']',r.value FROM game_saves s,json_each(s.save_json,'$.deletedCharacters') r WHERE r.type='object'),paths AS MATERIALIZED (
 SELECT user_id,path FROM game_recalled_pets WHERE source='save'
 UNION SELECT r.user_id,r.prefix||substr(j.fullkey,2) FROM roles r,json_tree(r.role) j WHERE j.type='object' AND (COALESCE(json_extract(j.value,'$.itemId'),json_extract(j.value,'$.id')) BETWEEN 920777472 AND 920777727 OR json_extract(j.value,'$.sealedPetSkill.id') IN (6074,6075) OR (json_extract(j.value,'$.recordedDefinition.type')=31 AND json_extract(j.value,'$.recordedDefinition.power1')=186 AND json_extract(j.value,'$.recordedDefinition.powerValue1') IN (6074,6075)))
),ordered AS MATERIALIZED (
 SELECT user_id,path,ROW_NUMBER() OVER(PARTITION BY user_id ORDER BY length(path) DESC,path DESC) AS step FROM paths
),cleaned(user_id,step,body) AS (
 SELECT s.user_id,0,s.save_json FROM game_saves s WHERE s.user_id IN(SELECT user_id FROM paths)
 UNION ALL SELECT c.user_id,t.step,json_remove(c.body,t.path) FROM cleaned c JOIN ordered t ON t.user_id=c.user_id AND t.step=c.step+1
),finished AS MATERIALIZED (
 SELECT user_id,body FROM cleaned c WHERE NOT EXISTS(SELECT 1 FROM ordered t WHERE t.user_id=c.user_id AND t.step=c.step+1)
)
UPDATE game_saves SET save_json=f.body,revision=revision+1,updated_at=CAST(strftime('%s','now') AS INTEGER)*1000
FROM finished f WHERE game_saves.user_id=f.user_id;
--> statement-breakpoint
UPDATE game_native_mail SET attachments_json=(
 SELECT json_group_array(json(a.value)) FROM json_each(game_native_mail.attachments_json) a
 WHERE json_type(a.value,'$.pet') IS NOT 'object' AND NOT COALESCE((COALESCE(json_extract(a.value,'$.itemId'),json_extract(a.value,'$.id')) BETWEEN 920777472 AND 920777727 OR json_extract(a.value,'$.sealedPetSkill.id') IN (6074,6075) OR (json_extract(a.value,'$.recordedDefinition.type')=31 AND json_extract(a.value,'$.recordedDefinition.power1')=186 AND json_extract(a.value,'$.recordedDefinition.powerValue1') IN (6074,6075))),0)
)
WHERE attachments_claimed_at IS NULL AND EXISTS(
 SELECT 1 FROM json_each(game_native_mail.attachments_json) a WHERE json_type(a.value,'$.pet')='object' OR (COALESCE(json_extract(a.value,'$.itemId'),json_extract(a.value,'$.id')) BETWEEN 920777472 AND 920777727 OR json_extract(a.value,'$.sealedPetSkill.id') IN (6074,6075) OR (json_extract(a.value,'$.recordedDefinition.type')=31 AND json_extract(a.value,'$.recordedDefinition.power1')=186 AND json_extract(a.value,'$.recordedDefinition.powerValue1') IN (6074,6075)))
);
--> statement-breakpoint
UPDATE game_battle_matches SET status='cancelled',revision=revision+1,
 state_json=json_set(state_json,'$.reason','pet_recall'),updated_at=CAST(strftime('%s','now') AS INTEGER)*1000
WHERE status IN('pending','active') AND EXISTS(
 SELECT 1 FROM game_battle_members m WHERE m.match_id=game_battle_matches.id AND m.user_id IN(SELECT user_id FROM game_recalled_pets)
);
--> statement-breakpoint
WITH roles AS (SELECT s.user_id,'$.characters['||r.key||']' AS prefix,r.value AS role FROM game_saves s,json_each(s.save_json,'$.characters') r WHERE r.type='object'
 UNION ALL SELECT s.user_id,'$.deletedCharacters['||r.key||']',r.value FROM game_saves s,json_each(s.save_json,'$.deletedCharacters') r WHERE r.type='object')
UPDATE game_pet_recall_audit SET remaining_pet_entries=(
 SELECT COUNT(*) FROM roles r,json_tree(r.role) j WHERE j.key='pet' AND j.type='object' AND json_extract(r.role,j.path||'.itemId') IS NOT NULL
)+(SELECT COUNT(*) FROM game_native_mail m,json_each(m.attachments_json) a WHERE m.attachments_claimed_at IS NULL AND m.deleted_at IS NULL AND json_type(a.value,'$.pet')='object'),remaining_book_entries=(
 SELECT COUNT(*) FROM roles r,json_tree(r.role) j WHERE j.type='object' AND (COALESCE(json_extract(j.value,'$.itemId'),json_extract(j.value,'$.id')) BETWEEN 920777472 AND 920777727 OR json_extract(j.value,'$.sealedPetSkill.id') IN (6074,6075) OR (json_extract(j.value,'$.recordedDefinition.type')=31 AND json_extract(j.value,'$.recordedDefinition.power1')=186 AND json_extract(j.value,'$.recordedDefinition.powerValue1') IN (6074,6075)))
)+(SELECT COUNT(*) FROM game_native_mail m,json_each(m.attachments_json) a WHERE m.attachments_claimed_at IS NULL AND m.deleted_at IS NULL AND (COALESCE(json_extract(a.value,'$.itemId'),json_extract(a.value,'$.id')) BETWEEN 920777472 AND 920777727 OR json_extract(a.value,'$.sealedPetSkill.id') IN (6074,6075) OR (json_extract(a.value,'$.recordedDefinition.type')=31 AND json_extract(a.value,'$.recordedDefinition.power1')=186 AND json_extract(a.value,'$.recordedDefinition.powerValue1') IN (6074,6075)))),completed_at=CAST(strftime('%s','now') AS INTEGER)*1000 WHERE generation='pets-and-rampage-20261125-v87';
