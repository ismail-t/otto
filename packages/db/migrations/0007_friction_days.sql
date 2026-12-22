ALTER TABLE "friction_signals" DROP CONSTRAINT "friction_signals_key_unique";--> statement-breakpoint
ALTER TABLE "projects" ALTER COLUMN "prompt_settings" SET DEFAULT '{"enabled":false,"maxPerSession":1,"maxPerUserDays":7,"dismissCooldownDays":30,"urlBlocklist":["*/checkout*","*/payment*"]}'::jsonb;--> statement-breakpoint
ALTER TABLE "friction_signals" ADD COLUMN "day" date DEFAULT current_date NOT NULL;--> statement-breakpoint
CREATE INDEX "friction_signals_project_day_idx" ON "friction_signals" USING btree ("project_id","day");--> statement-breakpoint
ALTER TABLE "friction_signals" ADD CONSTRAINT "friction_signals_key_unique" UNIQUE("project_id","kind","url","selector","day");--> statement-breakpoint
-- Proactive prompts start off (milestone 7): switch them off on existing projects too.
UPDATE "projects" SET "prompt_settings" = jsonb_set("prompt_settings", '{enabled}', 'false');
