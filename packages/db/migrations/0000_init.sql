-- pgvector must exist before the vector columns below. Added by hand to the generated migration.
CREATE EXTENSION IF NOT EXISTS vector;--> statement-breakpoint
CREATE TABLE "linear_issues" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"linear_issue_id" text NOT NULL,
	"identifier" text NOT NULL,
	"team_id" text NOT NULL,
	"title" text NOT NULL,
	"description_excerpt" text,
	"state_type" text NOT NULL,
	"url" text NOT NULL,
	"customer_need_count" integer DEFAULT 0 NOT NULL,
	"embedding" vector(1024),
	"embedding_model" text,
	"linear_updated_at" timestamp with time zone,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "linear_issues_workspace_issue_unique" UNIQUE("workspace_id","linear_issue_id"),
	CONSTRAINT "linear_issues_state_type_check" CHECK ("linear_issues"."state_type" in ('triage', 'backlog', 'unstarted', 'started', 'completed', 'canceled'))
);
--> statement-breakpoint
CREATE TABLE "linear_links" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"submission_id" uuid NOT NULL,
	"linear_issue_id" text NOT NULL,
	"linear_identifier" text NOT NULL,
	"kind" text NOT NULL,
	"customer_need_id" text,
	"state" text,
	"synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "linear_links_submission_issue_unique" UNIQUE("submission_id","linear_issue_id"),
	CONSTRAINT "linear_links_kind_check" CHECK ("linear_links"."kind" in ('created', 'merged', 'related')),
	CONSTRAINT "linear_links_state_check" CHECK ("linear_links"."state" in ('triage', 'backlog', 'unstarted', 'started', 'completed', 'canceled'))
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"reporter_id" uuid NOT NULL,
	"submission_id" uuid,
	"channel" text NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"provider_message_id" text,
	"error" text,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notifications_channel_check" CHECK ("notifications"."channel" in ('in_app', 'email')),
	CONSTRAINT "notifications_kind_check" CHECK ("notifications"."kind" in ('receipt', 'resolved', 'reporter_question')),
	CONSTRAINT "notifications_status_check" CHECK ("notifications"."status" in ('pending', 'sent', 'seen', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "friction_signals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"url" text NOT NULL,
	"selector" text DEFAULT '' NOT NULL,
	"count" integer DEFAULT 1 NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "friction_signals_key_unique" UNIQUE("project_id","kind","url","selector"),
	CONSTRAINT "friction_signals_kind_check" CHECK ("friction_signals"."kind" in ('rage_click', 'repeated_error', 'failed_request_after_action', 'dead_click', 'form_abandon', 'navigation_loop', 'long_idle')),
	CONSTRAINT "friction_signals_count_check" CHECK ("friction_signals"."count" > 0)
);
--> statement-breakpoint
CREATE TABLE "prompt_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"rule_id" uuid,
	"reporter_id" uuid,
	"anonymous_id" text,
	"url" text NOT NULL,
	"friction_kind" text,
	"shown_at" timestamp with time zone DEFAULT now() NOT NULL,
	"outcome" text,
	"outcome_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "prompt_events_workspace_id_id_unique" UNIQUE("workspace_id","id"),
	CONSTRAINT "prompt_events_outcome_check" CHECK ("prompt_events"."outcome" in ('answered', 'dismissed', 'muted')),
	CONSTRAINT "prompt_events_friction_kind_check" CHECK ("prompt_events"."friction_kind" in ('rage_click', 'repeated_error', 'failed_request_after_action', 'dead_click', 'form_abandon', 'navigation_loop', 'long_idle'))
);
--> statement-breakpoint
CREATE TABLE "prompt_rules" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"conditions" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"question" text NOT NULL,
	"sample_rate" real DEFAULT 1 NOT NULL,
	"delay_ms" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "prompt_rules_workspace_id_id_unique" UNIQUE("workspace_id","id"),
	CONSTRAINT "prompt_rules_kind_check" CHECK ("prompt_rules"."kind" in ('friction', 'moment')),
	CONSTRAINT "prompt_rules_sample_rate_check" CHECK ("prompt_rules"."sample_rate" >= 0 and "prompt_rules"."sample_rate" <= 1),
	CONSTRAINT "prompt_rules_delay_check" CHECK ("prompt_rules"."delay_ms" >= 0)
);
--> statement-breakpoint
CREATE TABLE "host_accounts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"external_id" text NOT NULL,
	"name" text,
	"plan" text,
	"mrr_cents" integer,
	"currency" text DEFAULT 'USD' NOT NULL,
	"traits" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"linear_customer_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "host_accounts_workspace_id_id_unique" UNIQUE("workspace_id","id"),
	CONSTRAINT "host_accounts_project_external_unique" UNIQUE("project_id","external_id"),
	CONSTRAINT "host_accounts_mrr_check" CHECK ("host_accounts"."mrr_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "reporters" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"external_id" text,
	"anonymous_id" text,
	"email" text,
	"name" text,
	"traits" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"host_account_id" uuid,
	"signed_up_at" timestamp with time zone,
	"last_seen_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reporters_workspace_id_id_unique" UNIQUE("workspace_id","id"),
	CONSTRAINT "reporters_project_external_unique" UNIQUE("project_id","external_id"),
	CONSTRAINT "reporters_project_anonymous_unique" UNIQUE("project_id","anonymous_id"),
	CONSTRAINT "reporters_identity_check" CHECK ("reporters"."external_id" is not null or "reporters"."anonymous_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "ai_results" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"submission_id" uuid NOT NULL,
	"model" text NOT NULL,
	"prompt_version" text NOT NULL,
	"is_current" boolean DEFAULT true NOT NULL,
	"title" text,
	"summary" text,
	"repro_steps" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"expected" text,
	"actual" text,
	"type" text,
	"severity" text,
	"severity_reasons" text,
	"area" text,
	"sentiment" text,
	"language" text,
	"actionability" real,
	"missing_info" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"raw" jsonb,
	"tokens_in" integer,
	"tokens_out" integer,
	"embedding" vector(1024),
	"embedding_model" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_results_type_check" CHECK ("ai_results"."type" in ('bug', 'idea', 'question', 'praise')),
	CONSTRAINT "ai_results_severity_check" CHECK ("ai_results"."severity" in ('critical', 'high', 'medium', 'low')),
	CONSTRAINT "ai_results_sentiment_check" CHECK ("ai_results"."sentiment" in ('positive', 'neutral', 'negative')),
	CONSTRAINT "ai_results_actionability_check" CHECK ("ai_results"."actionability" between 0 and 1)
);
--> statement-breakpoint
CREATE TABLE "evidence" (
	"submission_id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"screenshot_key" text,
	"annotations" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"element" jsonb,
	"console" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"network" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"trail" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"env" jsonb,
	"voice_key" text,
	"transcript" text,
	"attachments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "submission_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"submission_id" uuid NOT NULL,
	"actor_type" text NOT NULL,
	"actor_user_id" uuid,
	"kind" text NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "submission_events_actor_type_check" CHECK ("submission_events"."actor_type" in ('user', 'system', 'linear'))
);
--> statement-breakpoint
CREATE TABLE "submissions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"reporter_id" uuid,
	"ref" text NOT NULL,
	"client_id" text,
	"type" text,
	"type_source" text,
	"text" text NOT NULL,
	"translated_text" text,
	"language" text,
	"status" text DEFAULT 'new' NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"prompt_event_id" uuid,
	"url" text NOT NULL,
	"followups" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"priority" integer,
	"processed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "submissions_workspace_id_id_unique" UNIQUE("workspace_id","id"),
	CONSTRAINT "submissions_workspace_ref_unique" UNIQUE("workspace_id","ref"),
	CONSTRAINT "submissions_project_client_unique" UNIQUE("project_id","client_id"),
	CONSTRAINT "submissions_type_check" CHECK ("submissions"."type" in ('bug', 'idea', 'question', 'praise')),
	CONSTRAINT "submissions_type_source_check" CHECK ("submissions"."type_source" in ('user', 'ai')),
	CONSTRAINT "submissions_status_check" CHECK ("submissions"."status" in ('new', 'processing', 'needs_info', 'sent_to_linear', 'merged', 'ignored', 'failed')),
	CONSTRAINT "submissions_source_check" CHECK ("submissions"."source" in ('manual', 'friction', 'moment')),
	CONSTRAINT "submissions_priority_check" CHECK ("submissions"."priority" between 0 and 4)
);
--> statement-breakpoint
CREATE TABLE "linear_connections" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"linear_org_id" text NOT NULL,
	"linear_org_name" text,
	"access_token_enc" text NOT NULL,
	"refresh_token_enc" text,
	"token_expires_at" timestamp with time zone,
	"scopes" text[] DEFAULT '{}'::text[] NOT NULL,
	"webhook_id" text,
	"status" text DEFAULT 'active' NOT NULL,
	"connected_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "linear_connections_workspace_id_unique" UNIQUE("workspace_id"),
	CONSTRAINT "linear_connections_status_check" CHECK ("linear_connections"."status" in ('active', 'revoked', 'error'))
);
--> statement-breakpoint
CREATE TABLE "members" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text DEFAULT 'member' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "members_workspace_user_unique" UNIQUE("workspace_id","user_id"),
	CONSTRAINT "members_role_check" CHECK ("members"."role" in ('owner', 'admin', 'member'))
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"public_key" text NOT NULL,
	"allowed_domains" text[] DEFAULT '{}'::text[] NOT NULL,
	"branding" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"privacy_masks" jsonb DEFAULT '{"selectors":[]}'::jsonb NOT NULL,
	"prompt_settings" jsonb DEFAULT '{"enabled":true,"maxPerSession":1,"maxPerUserDays":7,"dismissCooldownDays":30,"urlBlocklist":["*/checkout*","*/payment*"]}'::jsonb NOT NULL,
	"linear_team_id" text,
	"linear_target_state_id" text,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "projects_public_key_unique" UNIQUE("public_key"),
	CONSTRAINT "projects_workspace_id_id_unique" UNIQUE("workspace_id","id")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"image" text,
	"email_verified" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "workspaces" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"region" text NOT NULL,
	"retention_days" integer DEFAULT 365 NOT NULL,
	"ai_monthly_token_budget" integer DEFAULT 5000000 NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspaces_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
ALTER TABLE "linear_issues" ADD CONSTRAINT "linear_issues_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "linear_links" ADD CONSTRAINT "linear_links_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "linear_links" ADD CONSTRAINT "linear_links_submission_fk" FOREIGN KEY ("workspace_id","submission_id") REFERENCES "public"."submissions"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_reporter_fk" FOREIGN KEY ("workspace_id","reporter_id") REFERENCES "public"."reporters"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_submission_fk" FOREIGN KEY ("workspace_id","submission_id") REFERENCES "public"."submissions"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "friction_signals" ADD CONSTRAINT "friction_signals_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "friction_signals" ADD CONSTRAINT "friction_signals_project_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_events" ADD CONSTRAINT "prompt_events_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_events" ADD CONSTRAINT "prompt_events_project_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_events" ADD CONSTRAINT "prompt_events_rule_fk" FOREIGN KEY ("workspace_id","rule_id") REFERENCES "public"."prompt_rules"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_events" ADD CONSTRAINT "prompt_events_reporter_fk" FOREIGN KEY ("workspace_id","reporter_id") REFERENCES "public"."reporters"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_rules" ADD CONSTRAINT "prompt_rules_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prompt_rules" ADD CONSTRAINT "prompt_rules_project_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "host_accounts" ADD CONSTRAINT "host_accounts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "host_accounts" ADD CONSTRAINT "host_accounts_project_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reporters" ADD CONSTRAINT "reporters_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reporters" ADD CONSTRAINT "reporters_project_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reporters" ADD CONSTRAINT "reporters_host_account_fk" FOREIGN KEY ("workspace_id","host_account_id") REFERENCES "public"."host_accounts"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_results" ADD CONSTRAINT "ai_results_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_results" ADD CONSTRAINT "ai_results_submission_fk" FOREIGN KEY ("workspace_id","submission_id") REFERENCES "public"."submissions"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_submission_fk" FOREIGN KEY ("workspace_id","submission_id") REFERENCES "public"."submissions"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submission_events" ADD CONSTRAINT "submission_events_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submission_events" ADD CONSTRAINT "submission_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submission_events" ADD CONSTRAINT "submission_events_submission_fk" FOREIGN KEY ("workspace_id","submission_id") REFERENCES "public"."submissions"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_project_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_reporter_fk" FOREIGN KEY ("workspace_id","reporter_id") REFERENCES "public"."reporters"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_prompt_event_fk" FOREIGN KEY ("workspace_id","prompt_event_id") REFERENCES "public"."prompt_events"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "linear_connections" ADD CONSTRAINT "linear_connections_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "linear_connections" ADD CONSTRAINT "linear_connections_connected_by_user_id_users_id_fk" FOREIGN KEY ("connected_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "linear_issues_state_idx" ON "linear_issues" USING btree ("workspace_id","state_type");--> statement-breakpoint
CREATE INDEX "linear_issues_embedding_idx" ON "linear_issues" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE INDEX "linear_links_issue_idx" ON "linear_links" USING btree ("workspace_id","linear_issue_id");--> statement-breakpoint
CREATE INDEX "notifications_reporter_status_idx" ON "notifications" USING btree ("reporter_id","status");--> statement-breakpoint
CREATE INDEX "prompt_events_reporter_shown_idx" ON "prompt_events" USING btree ("reporter_id","shown_at");--> statement-breakpoint
CREATE INDEX "prompt_events_anonymous_shown_idx" ON "prompt_events" USING btree ("project_id","anonymous_id","shown_at");--> statement-breakpoint
CREATE UNIQUE INDEX "ai_results_one_current_idx" ON "ai_results" USING btree ("submission_id") WHERE "ai_results"."is_current";--> statement-breakpoint
CREATE INDEX "ai_results_embedding_idx" ON "ai_results" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE INDEX "submission_events_submission_idx" ON "submission_events" USING btree ("submission_id","created_at");--> statement-breakpoint
CREATE INDEX "submissions_inbox_idx" ON "submissions" USING btree ("workspace_id","status","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "submissions_project_created_idx" ON "submissions" USING btree ("project_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "submissions_reporter_idx" ON "submissions" USING btree ("reporter_id");