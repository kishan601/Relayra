ALTER TABLE "conversations" ADD COLUMN "lease_owner" text;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "lease_until" bigint;