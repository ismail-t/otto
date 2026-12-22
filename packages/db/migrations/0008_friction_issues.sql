CREATE TABLE "friction_issues" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"url" text NOT NULL,
	"selector" text DEFAULT '' NOT NULL,
	"error" text DEFAULT '' NOT NULL,
	"generation" integer DEFAULT 1 NOT NULL,
	"linear_issue_id" text NOT NULL,
	"linear_identifier" text NOT NULL,
	"last_count" integer NOT NULL,
	"last_reported_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "friction_issues_workspace_id_id_unique" UNIQUE("workspace_id","id"),
	CONSTRAINT "friction_issues_key_unique" UNIQUE("project_id","kind","url","selector","error"),
	CONSTRAINT "friction_issues_kind_check" CHECK ("friction_issues"."kind" in ('rage_click', 'repeated_error', 'failed_request_after_action', 'dead_click', 'form_abandon', 'navigation_loop', 'long_idle'))
);
--> statement-breakpoint
ALTER TABLE "friction_signals" DROP CONSTRAINT "friction_signals_key_unique";--> statement-breakpoint
ALTER TABLE "friction_signals" ADD COLUMN "error" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "friction_issues" ADD CONSTRAINT "friction_issues_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "friction_issues" ADD CONSTRAINT "friction_issues_project_fk" FOREIGN KEY ("workspace_id","project_id") REFERENCES "public"."projects"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "friction_signals" ADD CONSTRAINT "friction_signals_key_unique" UNIQUE("project_id","kind","url","selector","error","day");