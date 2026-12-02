ALTER TABLE game_native_mail ADD COLUMN attachments_json TEXT;
--> statement-breakpoint
ALTER TABLE game_native_mail ADD COLUMN attachments_claimed_at INTEGER;
--> statement-breakpoint
ALTER TABLE game_native_mail ADD COLUMN attachment_revision INTEGER;
--> statement-breakpoint
ALTER TABLE game_native_mail ADD COLUMN claim_revision INTEGER;
--> statement-breakpoint
ALTER TABLE game_chat_messages ADD COLUMN items_json TEXT;
--> statement-breakpoint
ALTER TABLE game_private_chat_messages ADD COLUMN items_json TEXT;
