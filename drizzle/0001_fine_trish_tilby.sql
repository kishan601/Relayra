CREATE TABLE "ingested_ndr_events" (
	"ndr_id" text PRIMARY KEY NOT NULL,
	"awb" text NOT NULL,
	"ingested_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE INDEX "ingested_awb_idx" ON "ingested_ndr_events" USING btree ("awb");