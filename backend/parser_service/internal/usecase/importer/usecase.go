package importer

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"parser_service/internal/entity"
	"parser_service/internal/usecase"
)

type UseCase struct {
	sources       []usecase.Source
	writer        usecase.VacancyWriter
	batchSize     int
	sourceTimeout time.Duration
	logger        *slog.Logger
}

func New(sources []usecase.Source, writer usecase.VacancyWriter, batchSize int, sourceTimeout time.Duration, logger *slog.Logger) (*UseCase, error) {
	if batchSize < 1 || batchSize > 1000 {
		return nil, fmt.Errorf("batch size must be between 1 and 1000")
	}
	if sourceTimeout <= 0 {
		return nil, fmt.Errorf("source timeout must be positive")
	}
	return &UseCase{
		sources:       append([]usecase.Source(nil), sources...),
		writer:        writer,
		batchSize:     batchSize,
		sourceTimeout: sourceTimeout,
		logger:        logger,
	}, nil
}

// RunOnce processes sources independently. A failed source does not block others.
// Completed batches remain committed if a subsequent fetch or write fails.
func (u *UseCase) RunOnce(ctx context.Context) error {
	var failures []error
	for _, source := range u.sources {
		if err := ctx.Err(); err != nil {
			return errors.Join(append(failures, err)...)
		}
		count, err := u.importSource(ctx, source)
		if err != nil {
			failures = append(failures, fmt.Errorf("source %s: %w", source.Name(), err))
			u.logger.ErrorContext(ctx, "source import failed", "source", source.Name(), "submitted", count, "error", err)
			continue
		}
		u.logger.InfoContext(ctx, "source import completed", "source", source.Name(), "submitted", count)
	}
	return errors.Join(failures...)
}

func (u *UseCase) importSource(ctx context.Context, source usecase.Source) (int, error) {
	ctx, cancel := context.WithTimeout(ctx, u.sourceTimeout)
	defer cancel()
	submitted := 0
	err := source.Fetch(ctx, func(vacancies []entity.Vacancy) error {
		for start := 0; start < len(vacancies); start += u.batchSize {
			if err := ctx.Err(); err != nil {
				return err
			}
			batch := vacancies[start:min(start+u.batchSize, len(vacancies))]
			if err := u.writer.WriteBatch(ctx, batch); err != nil {
				return fmt.Errorf("write batch: %w", err)
			}
			submitted += len(batch)
		}
		return nil
	})
	if err == nil {
		err = ctx.Err()
	}
	return submitted, err
}
