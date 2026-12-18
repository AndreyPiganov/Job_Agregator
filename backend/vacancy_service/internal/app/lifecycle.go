package app

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"vacancy_service/pkg/grpcserver"

	"google.golang.org/grpc"
	"google.golang.org/grpc/health"
)

func runServer(ctx context.Context, logger *slog.Logger, grpcServer *grpcserver.Server, healthServer *health.Server) error {
	serverErrors := make(chan error, 1)
	go func() {
		logger.Info("gRPC server started", "address", grpcServer.Address())
		serverErrors <- grpcServer.Serve()
	}()

	var serveErr error
	select {
	case err := <-serverErrors:
		if !isExpectedServerStop(err) {
			serveErr = fmt.Errorf("serve gRPC: %w", err)
		}
	case <-ctx.Done():
		logger.Info("vacancy service stopping", "reason", ctx.Err())
	}

	healthServer.Shutdown()
	shutdownCtx, cancelShutdown := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancelShutdown()

	shutdownErr := grpcServer.Shutdown(shutdownCtx)

	logger.Info("vacancy service stopped")
	return errors.Join(serveErr, shutdownErr)
}

func isExpectedServerStop(err error) bool {
	return err == nil || errors.Is(err, grpc.ErrServerStopped)
}
