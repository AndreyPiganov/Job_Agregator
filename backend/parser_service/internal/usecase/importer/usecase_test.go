package importer

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"reflect"
	"testing"
	"time"

	"parser_service/internal/entity"
	"parser_service/internal/usecase"
)

type sourceStub struct {
	name  string
	fetch func(context.Context, func([]entity.Vacancy) error) error
}

func (s sourceStub) Name() string { return s.name }
func (s sourceStub) Fetch(ctx context.Context, emit func([]entity.Vacancy) error) error {
	return s.fetch(ctx, emit)
}

type writerFunc func(context.Context, []entity.Vacancy) error

func (f writerFunc) WriteBatch(ctx context.Context, vacancies []entity.Vacancy) error {
	return f(ctx, vacancies)
}

func newTestUseCase(t *testing.T, sources []usecase.Source, writer writerFunc) *UseCase {
	t.Helper()
	u, err := New(sources, writer, 2, time.Second, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	return u
}

func TestRunOnceBatchesPagesAndSkipsEmptyPages(t *testing.T) {
	var sizes []int
	var titles []string
	source := sourceStub{name: "fixture", fetch: func(ctx context.Context, emit func([]entity.Vacancy) error) error {
		if _, ok := ctx.Deadline(); !ok {
			t.Error("source has no deadline")
		}
		if err := emit(nil); err != nil {
			return err
		}
		return emit([]entity.Vacancy{{Title: "one"}, {Title: "two"}, {Title: "three"}})
	}}
	u := newTestUseCase(t, []usecase.Source{source}, func(_ context.Context, batch []entity.Vacancy) error {
		sizes = append(sizes, len(batch))
		for _, v := range batch {
			titles = append(titles, v.Title)
		}
		return nil
	})
	if err := u.RunOnce(context.Background()); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(sizes, []int{2, 1}) || !reflect.DeepEqual(titles, []string{"one", "two", "three"}) {
		t.Fatalf("unexpected batches: %v %v", sizes, titles)
	}
}

func TestWriteFailureStopsSourceButContinuesNextSource(t *testing.T) {
	wantErr := errors.New("upstream unavailable")
	emitErr := error(nil)
	sources := []usecase.Source{
		sourceStub{name: "first", fetch: func(_ context.Context, emit func([]entity.Vacancy) error) error {
			emitErr = emit(make([]entity.Vacancy, 5))
			return emitErr
		}},
		sourceStub{name: "second", fetch: func(_ context.Context, emit func([]entity.Vacancy) error) error {
			return emit([]entity.Vacancy{{Title: "second"}})
		}},
	}
	calls := 0
	u := newTestUseCase(t, sources, func(_ context.Context, batch []entity.Vacancy) error {
		calls++
		if calls == 2 {
			return wantErr
		}
		if calls == 3 && batch[0].Title != "second" {
			t.Error("failed source did not stop")
		}
		return nil
	})
	if err := u.RunOnce(context.Background()); !errors.Is(err, wantErr) {
		t.Fatalf("got %v", err)
	}
	if !errors.Is(emitErr, wantErr) || calls != 3 {
		t.Fatalf("calls=%d, emit error=%v", calls, emitErr)
	}
}

func TestCanceledContextDoesNotFetch(t *testing.T) {
	source := sourceStub{name: "unused", fetch: func(context.Context, func([]entity.Vacancy) error) error {
		t.Fatal("source called after cancellation")
		return nil
	}}
	u := newTestUseCase(t, []usecase.Source{source}, nil)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := u.RunOnce(ctx); !errors.Is(err, context.Canceled) {
		t.Fatalf("got %v", err)
	}
}

func TestSourceDeadline(t *testing.T) {
	source := sourceStub{name: "slow", fetch: func(ctx context.Context, _ func([]entity.Vacancy) error) error {
		<-ctx.Done()
		return ctx.Err()
	}}
	u := newTestUseCase(t, []usecase.Source{source}, nil)
	u.sourceTimeout = time.Millisecond
	if err := u.RunOnce(context.Background()); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("got %v", err)
	}
}

func TestNewRejectsInvalidLimits(t *testing.T) {
	for _, size := range []int{-1, 0, 1001} {
		if _, err := New(nil, nil, size, time.Second, nil); err == nil {
			t.Errorf("accepted size %d", size)
		}
	}
	if _, err := New(nil, nil, 100, 0, nil); err == nil {
		t.Error("accepted zero source timeout")
	}
}
