package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"syscall"

	"vacancy_service/config"
	"vacancy_service/internal/app"
	"vacancy_service/pkg/logger"
)

func main() {
	if err := run(); err != nil {
		_, _ = fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run() (runErr error) {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	cfg := config.Load()
	log, logFiles, err := logger.New(cfg.LogLevel, cfg.LogDir)
	if err != nil {
		return fmt.Errorf("configure logger: %w", err)
	}
	defer func() { runErr = errors.Join(runErr, logFiles.Close()) }()
	slog.SetDefault(log)
	return app.Run(ctx, cfg, log)
}
