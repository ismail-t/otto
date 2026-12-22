ALTER TABLE "linear_connections" ADD COLUMN "linear_org_url_key" text;--> statement-breakpoint
ALTER TABLE "linear_connections" ADD COLUMN "customer_requests" boolean;--> statement-breakpoint
ALTER TABLE "linear_connections" ADD COLUMN "last_synced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "linear_connections" ADD COLUMN "last_error" text;