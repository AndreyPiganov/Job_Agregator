ALTER TABLE "user"."application_vacancies"
  ADD COLUMN "dispatch_fingerprint" VARCHAR(64),
  ADD COLUMN "notify_after" TIMESTAMPTZ(3);
