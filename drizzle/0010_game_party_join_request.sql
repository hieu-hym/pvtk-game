ALTER TABLE game_party_invites ADD COLUMN join_request INTEGER NOT NULL DEFAULT 0 CHECK (join_request IN (0, 1));
--> statement-breakpoint
CREATE INDEX game_party_join_requests_leader ON game_party_invites (sender_id, expires_at) WHERE join_request = 1;
