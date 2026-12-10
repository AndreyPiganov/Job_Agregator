package app

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"vacancy_service/config"
	grpccontroller "vacancy_service/internal/controller/grpc"
	"vacancy_service/internal/repo/persistent"
	"vacancy_service/internal/repo/persistent/db"
	"vacancy_service/internal/usecase/vacancy"
	"vacancy_service/pkg/grpcserver"
	"vacancy_service/pkg/postgres"
)

func Run(ctx context.Context, cfg config.Config, logger *slog.Logger) (runErr error) {
	defer func() {
		if runErr != nil {
			logger.Error("vacancy service stopped with error", "error", runErr)
		}
	}()

	startupCtx, cancelStartup := context.WithTimeout(ctx, 20*time.Second)
	defer cancelStartup()

	pool, err := postgres.Open(startupCtx, cfg.DatabaseURL)
	if err != nil {
		return fmt.Errorf("open database: %w", err)
	}
	defer pool.Close()

	if err := db.Migrate(startupCtx, pool); err != nil {
		return fmt.Errorf("migrate database: %w", err)
	}
	cancelStartup()

	repository := persistent.NewVacancyRepository(pool)
	vacancies := vacancy.New(repository)
	options, err := grpccontroller.ServerOptions(logger)
	if err != nil {
		return err
	}
	grpcServer, err := grpcserver.New(cfg.GRPCPort, options...)
	if err != nil {
		return err
	}

	healthServer := grpccontroller.NewRouter(grpcServer.Server, vacancies, logger)
	return runServer(ctx, logger, grpcServer, healthServer)
}
