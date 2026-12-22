package habr

import (
	"context"
	"errors"
	"fmt"
	"runtime"
	"sync"
	"time"

	"parser_service/internal/entity"
)

// One shared start interval for search and details. A slow response can overlap
// the next request, but idle time never accumulates a burst of permits.
func (s *Source) waitTurn(ctx context.Context) error {
	for {
		s.mu.Lock()
		if s.blocked {
			s.mu.Unlock()
			return ErrBlocked
		}
		wait := time.Until(s.nextRequest)
		if wait <= 0 {
			s.nextRequest = time.Now().Add(s.delay)
			s.mu.Unlock()
			return ctx.Err()
		}
		s.mu.Unlock()
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(wait):
		}
	}
}

func (s *Source) suspend() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.blocked = true
	return ErrBlocked
}

func (s *Source) postpone(until time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if until.After(s.nextRequest) {
		s.nextRequest = until
	}
}

func workerCount(cpu, limit int) int {
	if limit == 0 {
		limit = 4
	}
	return max(1, min(cpu, limit, 4))
}

type detailResult struct {
	card    card
	vacancy entity.Vacancy
}

// Workers only fetch and parse. The caller serializes writes and owns seen.
func (s *Source) details(ctx context.Context, cards []card, emit func([]entity.Vacancy) error) (int, error) {
	if len(cards) == 0 {
		return 0, nil
	}
	ctx, cancel := context.WithCancelCause(ctx)
	defer cancel(nil)
	workers := min(len(cards), workerCount(runtime.GOMAXPROCS(0), s.maxWorkers))
	jobs := make(chan card, len(cards))
	for _, c := range cards {
		jobs <- c
	}
	close(jobs)
	results := make(chan detailResult, workers)
	var wg sync.WaitGroup
	for range workers {
		wg.Go(func() {
			for c := range jobs {
				if ctx.Err() != nil {
					return
				}
				detail, err := s.load(ctx, c.path)
				if errors.Is(err, errGone) {
					continue
				}
				if err != nil {
					cancel(fmt.Errorf("Habr detail: %w", err))
					return
				}
				row, err := posting(detail, c.path)
				if err != nil {
					s.logger.Warn("Habr skipped unusable vacancy", "path", c.path, "error", err)
					continue
				}
				select {
				case results <- detailResult{c, row}:
				case <-ctx.Done():
					return
				}
			}
		})
	}
	go func() { wg.Wait(); close(results) }()

	saved := 0
	var rows []entity.Vacancy
	var batch []card
	flush := func() {
		if len(rows) == 0 || ctx.Err() != nil {
			return
		}
		if err := emit(rows); err != nil {
			cancel(err)
			return
		}
		expires := time.Now().Add(24 * time.Hour)
		for _, c := range batch {
			s.seen[c.path] = version{c.stamp, expires}
		}
		saved += len(rows)
		rows = nil
		batch = nil
	}
	for result := range results {
		if ctx.Err() != nil {
			continue
		}
		rows = append(rows, result.vacancy)
		batch = append(batch, result.card)
		if len(rows) == 5 {
			flush()
		}
	}
	flush()
	if s.blocked {
		return saved, ErrBlocked
	}
	return saved, context.Cause(ctx)
}
