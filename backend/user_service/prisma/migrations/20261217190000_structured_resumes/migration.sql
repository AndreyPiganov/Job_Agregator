BEGIN;
-- AlterTable
ALTER TABLE "user"."resumes" ADD COLUMN     "education_text" TEXT,
ADD COLUMN     "structured" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "user"."resume_companies" (
    "resume_id" UUID NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "name" VARCHAR(250) NOT NULL,

    CONSTRAINT "resume_companies_pkey" PRIMARY KEY ("resume_id","ordinal")
);

-- CreateTable
CREATE TABLE "user"."resume_positions" (
    "resume_id" UUID NOT NULL,
    "company_index" INTEGER NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "position" VARCHAR(200) NOT NULL,
    "started_at" DATE NOT NULL,
    "ended_at" DATE,
    "description" TEXT NOT NULL,

    CONSTRAINT "resume_positions_pkey" PRIMARY KEY ("resume_id","company_index","ordinal")
);

-- CreateTable
CREATE TABLE "user"."resume_tags" (
    "resume_id" UUID NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "name" VARCHAR(250) NOT NULL,

    CONSTRAINT "resume_tags_pkey" PRIMARY KEY ("resume_id","ordinal")
);

-- CreateIndex
CREATE UNIQUE INDEX "resume_tags_resume_id_name_key" ON "user"."resume_tags"("resume_id", "name");

-- AddForeignKey
ALTER TABLE "user"."resume_companies" ADD CONSTRAINT "resume_companies_resume_id_fkey" FOREIGN KEY ("resume_id") REFERENCES "user"."resumes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user"."resume_positions" ADD CONSTRAINT "resume_positions_resume_id_company_index_fkey" FOREIGN KEY ("resume_id", "company_index") REFERENCES "user"."resume_companies"("resume_id", "ordinal") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user"."resume_tags" ADD CONSTRAINT "resume_tags_resume_id_fkey" FOREIGN KEY ("resume_id") REFERENCES "user"."resumes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "user"."resume_positions" ADD CONSTRAINT "position_period" CHECK ("ended_at" IS NULL OR "ended_at" >= "started_at");
COMMIT;
