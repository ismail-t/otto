CREATE TABLE "ai_calls" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"submission_id" uuid,
	"task" text NOT NULL,
	"model" text NOT NULL,
	"prompt_version" text NOT NULL,
	"attempt" integer DEFAULT 1 NOT NULL,
	"outcome" text NOT NULL,
	"error" text,
	"input" jsonb,
	"output" jsonb,
	"tokens_in" integer DEFAULT 0 NOT NULL,
	"tokens_out" integer DEFAULT 0 NOT NULL,
	"latency_ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_calls_task_check" CHECK ("ai_calls"."task" in ('screen', 'understand', 'judge', 'embed')),
	CONSTRAINT "ai_calls_outcome_check" CHECK ("ai_calls"."outcome" in ('ok', 'invalid_output', 'refused', 'error', 'over_budget')),
	CONSTRAINT "ai_calls_attempt_check" CHECK ("ai_calls"."attempt" between 1 and 2)
);
--> statement-breakpoint
ALTER TABLE "submissions" DROP CONSTRAINT "submissions_status_check";--> statement-breakpoint
ALTER TABLE "ai_results" ADD COLUMN "embedding_hash" text;--> statement-breakpoint
ALTER TABLE "ai_results" ADD COLUMN "duplicate_of_submission_id" uuid;--> statement-breakpoint
ALTER TABLE "ai_results" ADD COLUMN "duplicate_of_linear_issue_id" text;--> statement-breakpoint
ALTER TABLE "ai_results" ADD COLUMN "similarity" real;--> statement-breakpoint
ALTER TABLE "ai_results" ADD COLUMN "duplicate_verdict" text;--> statement-breakpoint
ALTER TABLE "ai_results" ADD COLUMN "duplicate_decision" text;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "screen_reason" text;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "needs_triage" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_calls" ADD CONSTRAINT "ai_calls_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_calls" ADD CONSTRAINT "ai_calls_submission_fk" FOREIGN KEY ("workspace_id","submission_id") REFERENCES "public"."submissions"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_calls_workspace_created_idx" ON "ai_calls" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "ai_calls_submission_idx" ON "ai_calls" USING btree ("submission_id");--> statement-breakpoint
CREATE INDEX "ai_results_duplicate_of_idx" ON "ai_results" USING btree ("workspace_id","duplicate_of_submission_id");--> statement-breakpoint
ALTER TABLE "ai_results" ADD CONSTRAINT "ai_results_duplicate_verdict_check" CHECK ("ai_results"."duplicate_verdict" in ('same', 'related', 'different'));--> statement-breakpoint
ALTER TABLE "ai_results" ADD CONSTRAINT "ai_results_duplicate_decision_check" CHECK ("ai_results"."duplicate_decision" in ('merge', 'possible_duplicate', 'new'));--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_screen_reason_check" CHECK ("submissions"."screen_reason" in ('empty', 'gibberish', 'spam', 'abuse', 'test'));--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_status_check" CHECK ("submissions"."status" in ('new', 'processing', 'triaged', 'needs_info', 'sent_to_linear', 'merged', 'ignored', 'failed'));