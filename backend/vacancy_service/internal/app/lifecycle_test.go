package app

import (
	"context"
	"io"
	"log/slog"
	"testing"

	"vacancy_service/pkg/grpcserver"

	"google.golang.org/grpc"
	"google.golang.org/grpc/health"
)

func TestRunServerStopsGRPCWhenContextIsCanceled(t *testing.T) {
	grpcServer, err := grpcserver.New("0")
	if err != nil {
		t.Fatalf("listen gRPC: %v", err)
	}

	healthServer := health.NewServer()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	if err := runServer(ctx, logger, grpcServer, healthServer); err != nil {
		t.Fatalf("runServer returned error: %v", err)
	}
}

func TestIsExpectedServerStop(t *testing.T) {
	tests := []error{
		grpc.ErrServerStopped,
		nil,
	}

	for _, err := range tests {
		if !isExpectedServerStop(err) {
			t.Fatalf("expected stop to be accepted: %v", err)
		}
	}
}
