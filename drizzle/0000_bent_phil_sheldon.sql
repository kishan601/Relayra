CREATE TABLE "conversations" (
	"id" text PRIMARY KEY NOT NULL,
	"awb" text NOT NULL,
	"tms_key_hash" text NOT NULL,
	"tms_api_key" text NOT NULL,
	"brand" text NOT NULL,
	"reason_code" text NOT NULL,
	"language" text NOT NULL,
	"state" text NOT NULL,
	"pending" jsonb,
	"last_interpretation" jsonb,
	"owner" text,
	"reminder_sent" boolean DEFAULT false NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	"last_customer_at" bigint,
	"resolved_at" bigint,
	"invalid_pin_attempts" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" text PRIMARY KEY NOT NULL,
	"conversation_id" text NOT NULL,
	"role" text NOT NULL,
	"text" text NOT NULL,
	"at" bigint NOT NULL,
	"meta" jsonb
);
--> statement-breakpoint
CREATE TABLE "operations" (
	"id" text PRIMARY KEY NOT NULL,
	"conversation_id" text NOT NULL,
	"awb" text NOT NULL,
	"type" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"status" text NOT NULL,
	"payload" jsonb NOT NULL,
	"attempts" bigint DEFAULT 0 NOT NULL,
	"last_error" text,
	"external_status" text,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL,
	CONSTRAINT "operations_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "shipment_cache" (
	"awb" text PRIMARY KEY NOT NULL,
	"brand" text NOT NULL,
	"reason_code" text NOT NULL,
	"status" text NOT NULL,
	"payment_mode" text NOT NULL,
	"language" text NOT NULL,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "timeline_events" (
	"id" text PRIMARY KEY NOT NULL,
	"conversation_id" text NOT NULL,
	"awb" text NOT NULL,
	"event" text NOT NULL,
	"detail" text NOT NULL,
	"at" bigint NOT NULL
);
--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operations" ADD CONSTRAINT "operations_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timeline_events" ADD CONSTRAINT "timeline_events_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "conv_awb_idx" ON "conversations" USING btree ("awb");--> statement-breakpoint
CREATE INDEX "conv_awb_key_idx" ON "conversations" USING btree ("awb","tms_key_hash");--> statement-breakpoint
CREATE INDEX "msg_conv_idx" ON "messages" USING btree ("conversation_id");--> statement-breakpoint
CREATE INDEX "ops_conv_idx" ON "operations" USING btree ("conversation_id");--> statement-breakpoint
CREATE INDEX "ops_awb_idx" ON "operations" USING btree ("awb");--> statement-breakpoint
CREATE INDEX "tl_conv_idx" ON "timeline_events" USING btree ("conversation_id");