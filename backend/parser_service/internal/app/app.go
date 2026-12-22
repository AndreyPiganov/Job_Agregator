package app

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"sync"
	"time"

	"parser_service/config"
	"parser_service/internal/client/vacancy"
	"parser_service/internal/source/habr"
	"parser_service/internal/source/hh"
	"parser_service/internal/source/hhhtml"
	"parser_service/internal/source/httpjson"
	"parser_service/internal/source/trudvsem"
	"parser_service/internal/usecase"
	"parser_service/internal/usecase/importer"

	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
)

func Run(ctx context.Context, cfg config.Config, logger *slog.Logger) error {
	connection, err := grpc.NewClient(cfg.VacancyGRPCURL, grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		return fmt.Errorf("configure vacancy gRPC client: %w", err)
	}
	defer connection.Close()

	writer := vacancy.New(connection, cfg.GRPCTimeout)
	if slices.Contains(cfg.Sources, "habr") {
		src := habr.New(cfg.HTTPUserAgent, cfg.Query, cfg.HTTPTimeout, cfg.RequestDelay, cfg.HabrDetailWorkers, logger)
		worker, err := importer.New([]usecase.Source{src}, writer, cfg.BatchSize, 50*time.Minute, logger)
		if err != nil {
			return err
		}
		var stop context.CancelFunc
		ctx, stop = context.WithCancel(ctx)
		var wg sync.WaitGroup
		wg.Go(func() { runHabr(ctx, worker) })
		defer func() { stop(); wg.Wait() }()
		if len(cfg.Sources) == 1 {
			<-ctx.Done()
			return nil
		}
	}
	sources := []usecase.Source{}
	for _, name := range cfg.Sources {
		switch name {
		case "hh":
			sources = append(sources, hh.New(httpjson.New(cfg.HTTPTimeout, cfg.RequestDelay, cfg.HTTPUserAgent, cfg.HHAccessToken), "https://api.hh.ru", cfg.Query, cfg.HHArea, cfg.MaxPages, cfg.PageSize, logger))
		case "hh_browser", "hh_hybrid":
			return runBrowser(ctx, cfg, writer, logger)
		case "hh_html":
			sources = append(sources, hhhtml.New(hhhtml.Options{
				UserAgent: cfg.HTTPUserAgent, Query: cfg.Query, Area: cfg.HHArea,
				MaxPages: cfg.MaxPages, MaxVacancies: cfg.HHHTMLMaxVacancies,
				Timeout: cfg.HTTPTimeout, Delay: max(cfg.HHHTMLDelay, cfg.RequestDelay), Cooldown: cfg.HHHTMLCooldown,
			}, logger))
		case "trudvsem":
			sources = append(sources, trudvsem.New(httpjson.New(cfg.HTTPTimeout, cfg.RequestDelay, cfg.HTTPUserAgent, ""), "https://opendata.trudvsem.ru/api/v1", cfg.Query, cfg.TrudvsemRegion, cfg.MaxPages, cfg.PageSize, logger))
		}
	}
	worker, err := importer.New(sources, writer, cfg.BatchSize, cfg.SourceTimeout, logger)
	if err != nil {
		return err
	}

	if len(sources) == 0 {
		logger.Warn("no source adapters registered; parser is idle, no data will be fetched")
		<-ctx.Done()
		return nil
	}
	return runLoop(ctx, cfg.Interval, worker.RunOnce, logger)
}

// Each cycle finishes before the next delay starts: runs never overlap.
func runLoop(ctx context.Context, interval time.Duration, run func(context.Context) error, logger *slog.Logger) error {
	for ctx.Err() == nil {
		if err := run(ctx); err != nil && ctx.Err() == nil {
			logger.ErrorContext(ctx, "import cycle failed", "error", err)
		}
		timer := time.NewTimer(interval)
		select {
		case <-ctx.Done():
			timer.Stop()
			return nil
		case <-timer.C:
		}
	}
	return nil
}

func runHabr(ctx context.Context, worker *importer.UseCase) {
	clock := time.NewTicker(time.Hour)
	defer clock.Stop()
	for ctx.Err() == nil {
		err := worker.RunOnce(ctx)
		if errors.Is(err, habr.ErrBlocked) {
			return
		}
		select {
		case <-ctx.Done():
			return
		case <-clock.C:
		}
	}
}
