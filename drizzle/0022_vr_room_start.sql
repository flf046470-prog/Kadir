ALTER TABLE "virtual_date_invites" ADD COLUMN "room_started_at" timestamp with time zone;
--> statement-breakpoint
-- Prior releases already charged both participants when these invitations were accepted.
UPDATE virtual_date_invites SET room_started_at = responded_at WHERE status = 'accepted';
