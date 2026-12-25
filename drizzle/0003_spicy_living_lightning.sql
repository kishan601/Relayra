CREATE TABLE IF NOT EXISTS "ai_provider_profiles" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"base_url" text NOT NULL,
	"api_key_enc" text,
	"model" text NOT NULL,
	"fallback_model" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_runtime_settings" (
	"id" text PRIMARY KEY NOT NULL,
	"active_profile_id" text,
	"active_model" text,
	"updated_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "brand_configs" (
	"name" text PRIMARY KEY NOT NULL,
	"tone" text DEFAULT 'polite' NOT NULL,
	"languages" jsonb NOT NULL,
	"allowed_actions" jsonb NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" bigint NOT NULL,
	"updated_at" bigint NOT NULL
);

