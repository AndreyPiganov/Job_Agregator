package repo

import (
	"context"
	"time"

	"vacancy_service/internal/entity"
)

// VacancyRepository is the persistence port required by the vacancy use case.
// Implementations may use PostgreSQL, memory, or another storage adapter.
type VacancyRepository interface {
	GetByID(ctx context.Context, id int64) (entity.Vacancy, error)
	List(ctx context.Context, criteria ListCriteria) ([]entity.Vacancy, int32, error)
	Upsert(ctx context.Context, vacancy entity.Vacancy) (entity.Vacancy, error)
	UpsertBatch(ctx context.Context, vacancies []entity.Vacancy) ([]entity.Vacancy, error)
}

type ListCriteria struct {
	entity.CatalogFilters
	Keyword      string
	Cities       []string
	SearchFields []entity.VacancySearchField
	MinSalary    *float64
	MaxSalary    *float64
	Currency     string
	Sort         entity.VacancySort
	CreatedAfter *time.Time
	Offset       int
	Limit        int
}
