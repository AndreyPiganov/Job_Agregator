ALTER TABLE "user"."user_profiles"
  ADD COLUMN "desired_salary_rub" INTEGER,
  ADD COLUMN "reply_templates" JSONB NOT NULL DEFAULT '[]';
