-- Xóa dữ liệu top theo yêu cầu; giữ các chỉ số và thành tích của nhân vật.
DELETE FROM game_role_rankings;
--> statement-breakpoint
DELETE FROM game_ranking_stage;
--> statement-breakpoint
DELETE FROM game_ranking_accounts;
--> statement-breakpoint
UPDATE game_ranking_refresh SET pending=0,started_at=0,cursor='',
  completed_at=CAST(strftime('%s','now') AS INTEGER)*1000,
  next_at=CAST(strftime('%s','now') AS INTEGER)*1000+86400000 WHERE id=1;
