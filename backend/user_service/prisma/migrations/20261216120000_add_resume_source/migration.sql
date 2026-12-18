-- Источник резюме: "manual" (создано в платформе) или "hh" (подтянуто с hh.ru).
-- Хэш/ID резюме на hh.ru и URL карточки для резюме, распарсенных с hh.ru.
ALTER TABLE "user"."resumes"
  ADD COLUMN "source" text NOT NULL DEFAULT 'manual',
  ADD COLUMN "hh_resume_id" text,
  ADD COLUMN "hh_resume_url" varchar(512);

CREATE INDEX "resumes_user_id_hh_resume_id_idx"
  ON "user"."resumes" ("user_id", "hh_resume_id");

ALTER TABLE "user"."resumes"
  ADD CONSTRAINT "resumes_user_id_hh_resume_id_key"
  UNIQUE ("user_id", "hh_resume_id");