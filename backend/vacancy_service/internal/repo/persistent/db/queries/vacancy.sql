-- sqlc reads this file and generates Go methods from each annotated query.
-- Example: "-- name: ListVacancies :many" becomes queries.ListVacancies(ctx, params).

-- name: ListVacancies :many
SELECT 
    sqlc.embed(vacancy),
    sqlc.embed(company)
FROM "Vacancy" vacancy
JOIN "Company" company ON company."id" = vacancy."companyId"
ORDER BY vacancy."createdAt" DESC, vacancy."id" DESC
LIMIT $1 OFFSET $2;

-- name: GetVacancyByID :one
SELECT 
    sqlc.embed(vacancy),
    sqlc.embed(company)
FROM "Vacancy" vacancy
JOIN "Company" company ON company."id" = vacancy."companyId"
WHERE vacancy."id" = $1;

-- name: UpsertCompany :one
INSERT INTO "Company" ("name")
VALUES ($1)
ON CONFLICT ("name") DO UPDATE SET "name" = EXCLUDED."name"
RETURNING "id";

-- name: UpsertVacancy :one
-- Upsert means: insert if link is new, update if link already exists.
-- This is important for parser imports where the same vacancy can be seen repeatedly.
INSERT INTO "Vacancy" ("title", "description", "companyId", "salary", "link", "city", "updatedAt", salary_from, salary_to, salary_currency, salary_gross, work_format, experience, employment)
VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP, $7, $8, $9, $10, $11, $12, $13)
ON CONFLICT ("link") DO UPDATE SET
    "title" = EXCLUDED."title",
    "description" = EXCLUDED."description",
    "companyId" = EXCLUDED."companyId",
    "salary" = EXCLUDED."salary",
    salary_from = EXCLUDED.salary_from,
    salary_to = EXCLUDED.salary_to,
    salary_currency = EXCLUDED.salary_currency,
    salary_gross = EXCLUDED.salary_gross,
    work_format = EXCLUDED.work_format,
    experience = EXCLUDED.experience,
    employment = EXCLUDED.employment,
    "city" = EXCLUDED."city",
    "updatedAt" = CURRENT_TIMESTAMP
RETURNING
    "id" AS id,
    "title" AS title,
    "description" AS description,
    "companyId" AS company_id,
    "salary" AS salary,
    salary_from,
    salary_to,
    salary_currency,
    salary_gross,
    work_format,
    experience,
    employment,
    "link" AS link,
    "city" AS city,
    "createdAt" AS created_at,
    "updatedAt" AS updated_at;

-- name: ListVacanciesByCompany :many
SELECT
    sqlc.embed(vacancy),
    sqlc.embed(company)
FROM "Vacancy" vacancy
JOIN "Company" company ON company."id" = vacancy."companyId"
WHERE company."name" = $1
ORDER BY vacancy."createdAt" DESC, vacancy."id" DESC;

-- name: ListVacanciesBySalaryRange :many
SELECT
    sqlc.embed(vacancy),
    sqlc.embed(company)
FROM "Vacancy" vacancy
JOIN "Company" company ON company."id" = vacancy."companyId"
WHERE (COALESCE(vacancy.salary_to, vacancy.salary) >= $1
       OR (vacancy.salary_to IS NULL AND vacancy.salary IS NULL AND vacancy.salary_from IS NOT NULL))
  AND (COALESCE(vacancy.salary_from, vacancy.salary) <= $2
       OR (vacancy.salary_from IS NULL AND vacancy.salary IS NULL AND vacancy.salary_to IS NOT NULL))
  AND vacancy.salary_currency IS NOT DISTINCT FROM sqlc.narg(currency)::text
ORDER BY COALESCE(vacancy.salary_from, vacancy.salary_to, vacancy.salary) DESC NULLS LAST, vacancy."createdAt" DESC;
