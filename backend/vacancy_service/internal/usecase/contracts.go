// Package usecase defines the application operations exposed to controllers.
package usecase

import (
	"context"

	"vacancy_service/internal/entity"
)

type Vacancy interface {
	GetByID(ctx context.Context, id int64) (entity.Vacancy, error)
	List(ctx context.Context, input entity.ListVacanciesInput) (entity.ListVacanciesResult, error)
	Create(ctx context.Context, input entity.CreateVacancyInput) (entity.Vacancy, error)
	CreateBatch(ctx context.Context, inputs []entity.CreateVacancyInput) ([]entity.Vacancy, error)
}
