ALTER TABLE "ai_results" ADD COLUMN "public_title" text;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "known_issue_id" uuid;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "known_issue_same" boolean;