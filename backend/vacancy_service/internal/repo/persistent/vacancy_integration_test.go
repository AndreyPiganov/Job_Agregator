package persistent

import (
	"context"
	"fmt"
	"os"
	"testing"
	"time"

	"vacancy_service/internal/entity"
	"vacancy_service/internal/repo"
	"vacancy_service/internal/repo/persistent/db"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Uses a private schema and never touches existing public tables.
func TestPostgresSalaryUpgradeAndImport(t *testing.T) {
	address := os.Getenv("VACANCY_TEST_DATABASE_URL")
	if address == "" {
		t.Skip("set VACANCY_TEST_DATABASE_URL to run isolated PostgreSQL integration test")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	admin, err := pgxpool.New(ctx, address)
	if err != nil {
		t.Fatal(err)
	}
	defer admin.Close()
	schema := fmt.Sprintf("vacancy_test_%d", time.Now().UnixNano())
	identifier := pgx.Identifier{schema}.Sanitize()
	if _, err := admin.Exec(ctx, "CREATE SCHEMA "+identifier); err != nil {
		t.Fatal(err)
	}
	defer func() {
		cleanup, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_, _ = admin.Exec(cleanup, "DROP SCHEMA "+identifier+" CASCADE")
	}()
	cfg, err := pgxpool.ParseConfig(address)
	if err != nil {
		t.Fatal(err)
	}
	cfg.ConnConfig.RuntimeParams["search_path"] = schema
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	// Exercise the exact pre-upgrade schema, including an existing salary row.
	if _, err := pool.Exec(ctx, `CREATE TABLE "Company" (id SERIAL PRIMARY KEY, name VARCHAR NOT NULL UNIQUE);
CREATE TABLE "Vacancy" (id SERIAL PRIMARY KEY, title VARCHAR NOT NULL, description VARCHAR NOT NULL, "companyId" INTEGER NOT NULL REFERENCES "Company"(id), salary DOUBLE PRECISION NOT NULL, link VARCHAR NOT NULL UNIQUE, city VARCHAR NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP);
INSERT INTO "Company" (name) VALUES ('Legacy');
INSERT INTO "Vacancy" (title, description, "companyId", salary, link, city) VALUES ('Legacy', 'Old data', 1, 150, 'https://example.com/legacy', 'Moscow')`); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if err := db.Migrate(ctx, pool); err != nil {
			t.Fatal(err)
		}
	}
	r := NewVacancyRepository(pool)
	legacy, err := r.GetByID(ctx, 1)
	if err != nil || legacy.Salary == nil || *legacy.Salary != 150 || legacy.Currency != nil {
		t.Fatalf("legacy changed: %+v, %v", legacy, err)
	}
	from, to, rub, usd, gross := 100.0, 200.0, "RUB", "USD", false
	inputs := []entity.Vacancy{
		{Title: "RUB", Description: "Range", Link: "https://example.com/rub", SalaryFrom: &from, SalaryTo: &to, Currency: &rub, SalaryGross: &gross, Company: &entity.Company{Name: "New"}},
		{Title: "USD", Description: "Upper bound", Link: "https://example.com/usd", SalaryTo: &to, Currency: &usd, Company: &entity.Company{Name: "New"}},
		{Title: "Unknown", Description: "No salary", Link: "https://example.com/unknown", Company: &entity.Company{Name: "New"}},
	}
	created, err := r.UpsertBatch(ctx, inputs)
	if err != nil {
		t.Fatal(err)
	}
	if created[0].Salary != nil || created[0].SalaryGross == nil || *created[0].SalaryGross || created[2].SalaryFrom != nil {
		t.Fatalf("null/false not preserved: %+v", created)
	}
	minimum := 150.0
	for _, test := range []struct{ currency, title string }{{"RUB", "RUB"}, {"USD", "USD"}, {"", "Legacy"}} {
		rows, _, err := r.List(ctx, repo.ListCriteria{MinSalary: &minimum, Currency: test.currency, Sort: entity.VacancySortSalaryDesc, Limit: 10})
		if err != nil || len(rows) != 1 || rows[0].Title != test.title {
			t.Fatalf("currency %s: %+v, %v", test.currency, rows, err)
		}
	}
	inputs[0].Link = "https://spb.hh.ru/vacancy/123"
	inputs[0].Description = "Удалённая работа, опыт от 1 до 3 лет, полная занятость"
	if _, err := r.Upsert(ctx, inputs[0]); err != nil {
		t.Fatal(err)
	}
	criteria := repo.ListCriteria{CatalogFilters: entity.CatalogFilters{Source: "hh", WorkFormat: "remote", Experience: "1_3", Employment: "full", WithSalary: true}, Limit: 1}
	selected, n, err := r.List(ctx, criteria)
	if err != nil || len(selected) != 1 || n != 1 {
		t.Fatalf("filtered: %+v, %d %v", selected, n, err)
	}
	criteria.Exclude = "test, УДАЛЁННАЯ"
	if _, n, err := r.List(ctx, criteria); err != nil || n != 0 {
		t.Fatalf("excluded: %d %v", n, err)
	}
	inputs[0].Link = "https://example.com/rub"
	// Re-import removes a formerly known salary without creating a duplicate.
	inputs[0].SalaryFrom, inputs[0].SalaryTo, inputs[0].Currency, inputs[0].SalaryGross = nil, nil, nil, nil
	updated, err := r.Upsert(ctx, inputs[0])
	if err != nil {
		t.Fatal(err)
	}
	if updated.ID != created[0].ID || updated.SalaryFrom != nil || updated.Currency != nil {
		t.Fatalf("upsert failed: %+v", updated)
	}
	for _, offset := range []int{1, 4, 5, 6} {
		page, n, err := r.List(ctx, repo.ListCriteria{Offset: offset, Limit: 2})
		want := max(0, min(2, 5-offset))
		if err != nil || n != 5 || len(page) != want {
			t.Fatalf("offset %d: rows=%d, total=%d, err=%v", offset, len(page), n, err)
		}
	}
	all, total, err := r.List(ctx, repo.ListCriteria{Limit: 10})
	if err != nil || len(all) != 5 || total != 5 {
		t.Fatalf("unexpected total %d, %v", len(all), err)
	}
}
