package usecase

import (
	"context"

	"parser_service/internal/entity"
)

// Source fetches pages and synchronously emits normalized vacancies. It owns
// pagination, source-specific mapping, rate limits and HTTP request handling.
// Fetch must stop on context cancellation or an emit error; it must not call
// emit concurrently or after returning.
type Source interface {
	Name() string
	Fetch(ctx context.Context, emit func([]entity.Vacancy) error) error
}

type VacancyWriter interface {
	WriteBatch(ctx context.Context, vacancies []entity.Vacancy) error
}
