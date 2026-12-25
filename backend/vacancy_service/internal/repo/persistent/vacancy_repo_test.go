package persistent

import (
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"vacancy_service/internal/entity"
	"vacancy_service/internal/repo"
	"vacancy_service/internal/repo/persistent/db"
)

func TestVacancyFromGetRowMapsCompanyAndTimestamps(t *testing.T) {
	createdAt := pgtype.Timestamp{Time: time.Date(2024, 1, 2, 3, 4, 5, 0, time.UTC), Valid: true}
	updatedAt := pgtype.Timestamp{Time: time.Date(2024, 1, 3, 4, 5, 6, 0, time.UTC), Valid: true}

	row := db.GetVacancyByIDRow{
		Vacancy: db.Vacancy{
			ID:          42,
			Title:       "Backend Engineer",
			Description: "Build services",
			CompanyId:   7,
			Salary:      pgtype.Float8{Float64: 180000, Valid: true},
			Link:        "https://example.com/job",
			City:        "Remote",
			CreatedAt:   createdAt,
			UpdatedAt:   updatedAt,
		},
		Company: db.Company{ID: 7, Name: "Acme"},
	}

	vacancy := vacancyFromJoinRow(row.Vacancy, row.Company)

	if vacancy.ID != 42 {
		t.Fatalf("expected id 42, got %d", vacancy.ID)
	}
	if vacancy.Company == nil || vacancy.Company.Name != "Acme" {
		t.Fatalf("expected company to be mapped, got %#v", vacancy.Company)
	}
	if vacancy.CreatedAt != createdAt.Time {
		t.Fatalf("expected createdAt %v, got %v", createdAt.Time, vacancy.CreatedAt)
	}
	if vacancy.UpdatedAt != updatedAt.Time {
		t.Fatalf("expected updatedAt %v, got %v", updatedAt.Time, vacancy.UpdatedAt)
	}
}

func TestVacancyFromUpsertRowUsesDomainShape(t *testing.T) {
	createdAt := pgtype.Timestamp{Time: time.Date(2024, 1, 2, 3, 4, 5, 0, time.UTC), Valid: true}
	updatedAt := pgtype.Timestamp{Time: time.Date(2024, 1, 3, 4, 5, 6, 0, time.UTC), Valid: true}

	row := db.UpsertVacancyRow{
		ID:          12,
		Title:       "DevOps",
		Description: "Deploy",
		CompanyID:   9,
		Salary:      pgtype.Float8{Float64: 150000, Valid: true},
		Link:        "https://example.com/devops",
		City:        "Berlin",
		CreatedAt:   createdAt,
		UpdatedAt:   updatedAt,
	}

	vacancy := vacancyFromUpsertRow(row)
	if vacancy.CompanyID != 9 {
		t.Fatalf("expected companyId 9, got %d", vacancy.CompanyID)
	}
	if vacancy.Company != nil {
		t.Fatalf("expected company to be nil for upsert row, got %#v", vacancy.Company)
	}
	if vacancy.Title != "DevOps" {
		t.Fatalf("expected title %q, got %q", "DevOps", vacancy.Title)
	}
}

func TestNewVacancyFilterQueryParams(t *testing.T) {
	minSalary := 1000.0
	createdAfter := time.Date(2026, time.August, 9, 12, 0, 0, 0, time.UTC)
	criteria := repo.ListCriteria{
		MinSalary:    &minSalary,
		CreatedAfter: &createdAfter,
		Cities:       []string{"Moscow", "KAZAN"},
		SearchFields: []entity.VacancySearchField{entity.VacancySearchCompanyName},
	}

	params := newVacancyFilterQueryParams(criteria)

	if !params.hasMinSalary || params.minSalary != minSalary {
		t.Fatalf("expected enabled min salary %v, got enabled=%v value=%v", minSalary, params.hasMinSalary, params.minSalary)
	}
	if params.hasMaxSalary {
		t.Fatal("expected absent max salary to stay disabled")
	}
	if !params.hasCreatedAfter || !params.createdAfter.Equal(createdAfter) {
		t.Fatalf("expected enabled createdAfter %v, got enabled=%v value=%v", createdAfter, params.hasCreatedAfter, params.createdAfter)
	}
	if len(params.cities) != 2 || params.cities[0] != "moscow" || params.cities[1] != "kazan" {
		t.Fatalf("expected normalized cities, got %#v", params.cities)
	}
	if params.searchByTitle || params.searchByDescription || !params.searchByCompanyName {
		t.Fatalf("unexpected search flags: %#v", params)
	}
	if criteria.Cities[0] != "Moscow" {
		t.Fatalf("input criteria was mutated: %#v", criteria.Cities)
	}
}

func TestVacancyOrderBy(t *testing.T) {
	tests := map[entity.VacancySort]string{
		entity.VacancySortDateDesc:   `vacancy."createdAt" DESC, vacancy.id DESC`,
		entity.VacancySortDateAsc:    `vacancy."createdAt" ASC, vacancy.id ASC`,
		entity.VacancySortSalaryDesc: `COALESCE(vacancy.salary_from, vacancy.salary_to, vacancy.salary) DESC NULLS LAST, vacancy."createdAt" DESC, vacancy.id DESC`,
		entity.VacancySortSalaryAsc:  `COALESCE(vacancy.salary_from, vacancy.salary_to, vacancy.salary) ASC NULLS LAST, vacancy."createdAt" DESC, vacancy.id DESC`,
		"invalid":                    `vacancy."createdAt" DESC, vacancy.id DESC`,
	}

	for sort, expected := range tests {
		t.Run(string(sort), func(t *testing.T) {
			if actual := vacancyOrderBy(sort); actual != expected {
				t.Fatalf("expected %q, got %q", expected, actual)
			}
		})
	}
}

func TestVacancyAttributesUseStoredOrInferFallback(t *testing.T) {
	storedRow := db.Vacancy{
		ID:          1,
		Title:       "Go Developer",
		Description: "Обычное описание без ключевых слов",
		WorkFormat:  pgtype.Text{String: "hybrid", Valid: true},
		Experience:  pgtype.Text{String: "3_6", Valid: true},
		Employment:  pgtype.Text{String: "full", Valid: true},
	}
	stored := toDomainVacancy(storedRow)
	if stored.WorkFormat == nil || *stored.WorkFormat != "hybrid" {
		t.Fatalf("expected stored work_format hybrid, got %v", stored.WorkFormat)
	}
	if stored.Experience == nil || *stored.Experience != "3_6" {
		t.Fatalf("expected stored experience 3_6, got %v", stored.Experience)
	}
	if stored.Employment == nil || *stored.Employment != "full" {
		t.Fatalf("expected stored employment full, got %v", stored.Employment)
	}

	legacyRow := db.Vacancy{
		ID:          2,
		Title:       "Backend Go (удалённо)",
		Description: "Требуется опыт от 1 до 3 лет, полная занятость.",
	}
	legacy := toDomainVacancy(legacyRow)
	if legacy.WorkFormat == nil || *legacy.WorkFormat != "remote" {
		t.Fatalf("expected inferred work_format remote, got %v", legacy.WorkFormat)
	}
	if legacy.Experience == nil || *legacy.Experience != "1_3" {
		t.Fatalf("expected inferred experience 1_3, got %v", legacy.Experience)
	}
	if legacy.Employment == nil || *legacy.Employment != "full" {
		t.Fatalf("expected inferred employment full, got %v", legacy.Employment)
	}
}