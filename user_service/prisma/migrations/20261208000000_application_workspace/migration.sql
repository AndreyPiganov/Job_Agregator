CREATE TABLE "user"."application_settings" (
  "user_id" UUID PRIMARY KEY REFERENCES "user"."users"("id") ON DELETE CASCADE,
  "tracks" TEXT[] NOT NULL DEFAULT ARRAY['node', 'go', 'devops'],
  "minimum_salary" INTEGER NOT NULL DEFAULT 0 CHECK ("minimum_salary" >= 0),
  "remote_only" BOOLEAN NOT NULL DEFAULT false,
  "minimum_match" INTEGER NOT NULL DEFAULT 85 CHECK ("minimum_match" BETWEEN 85 AND 100),
  "daily_limit" INTEGER NOT NULL DEFAULT 5 CHECK ("daily_limit" BETWEEN 1 AND 20),
  "mode" TEXT NOT NULL DEFAULT 'draft' CHECK ("mode" IN ('draft', 'manual', 'auto')),
  "resume_id" UUID,
  "hh_resume_id" TEXT,
  "hh_resume_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "hh_session" TEXT,
  "hh_code_hash" TEXT UNIQUE,
  "hh_code_expires" TIMESTAMPTZ(3),
  "telegram_chat_id" TEXT UNIQUE,
  "telegram_code_hash" TEXT UNIQUE,
  "telegram_code_expires" TIMESTAMPTZ(3)
);

CREATE TABLE "user"."application_vacancies" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL REFERENCES "user"."users"("id") ON DELETE CASCADE,
  "hh_id" TEXT NOT NULL,
  "url" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "salary_max" INTEGER,
  "work_format" TEXT NOT NULL DEFAULT 'unknown',
  "state" TEXT NOT NULL DEFAULT 'new',
  "score" INTEGER CHECK ("score" BETWEEN 0 AND 100),
  "gaps" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "cover_letter" TEXT NOT NULL DEFAULT '',
  "reason" TEXT NOT NULL DEFAULT '',
  "dispatch_at" TIMESTAMPTZ(3),
  "notified_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  UNIQUE ("user_id", "hh_id")
);

CREATE INDEX "application_vacancies_state_updated_at_idx" ON "user"."application_vacancies"("state", "updated_at");
CREATE INDEX "application_vacancies_user_id_dispatch_at_idx" ON "user"."application_vacancies"("user_id", "dispatch_at");
