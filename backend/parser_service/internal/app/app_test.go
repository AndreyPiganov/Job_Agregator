package app

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"testing"
	"time"

	"parser_service/config"
)

func TestRunLoopContinuesAfterErrorAndStopsOnCancellation(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	calls := 0
	err := runLoop(ctx, time.Millisecond, func(context.Context) error {
		calls++
		if calls == 2 {
			cancel()
		}
		return errors.New("source unavailable")
	}, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil || calls != 2 {
		t.Fatalf("calls=%d error=%v", calls, err)
	}
}

func TestIdleAppStopsWithoutVacancyConnection(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	cfg := config.Config{VacancyGRPCURL: "localhost:1", BatchSize: 100, SourceTimeout: time.Second, GRPCTimeout: time.Second}
	if err := Run(ctx, cfg, slog.New(slog.NewTextHandler(io.Discard, nil))); err != nil {
		t.Fatal(err)
	}
}
