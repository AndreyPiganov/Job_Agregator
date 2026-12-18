package grpcserver

import (
	"context"
	"errors"
	"net"
	"testing"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
	healthv1 "google.golang.org/grpc/health/grpc_health_v1"
)

type blockingHealth struct {
	healthv1.UnimplementedHealthServer
	started chan struct{}
}

func (h *blockingHealth) Check(ctx context.Context, _ *healthv1.HealthCheckRequest) (*healthv1.HealthCheckResponse, error) {
	close(h.started)
	<-ctx.Done()
	return nil, ctx.Err()
}

func TestShutdownCancelsActiveRPCWhenContextExpires(t *testing.T) {
	server, err := New("0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(server.Server.Stop)
	health := &blockingHealth{started: make(chan struct{})}
	healthv1.RegisterHealthServer(server.Server, health)
	serveDone := make(chan error, 1)
	go func() { serveDone <- server.Serve() }()

	_, port, err := net.SplitHostPort(server.Address())
	if err != nil {
		t.Fatal(err)
	}
	connection, err := grpc.NewClient(net.JoinHostPort("127.0.0.1", port),
		grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = connection.Close() })
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	callDone := make(chan error, 1)
	go func() {
		_, err := healthv1.NewHealthClient(connection).Check(ctx, &healthv1.HealthCheckRequest{})
		callDone <- err
	}()
	select {
	case <-health.started:
	case <-ctx.Done():
		t.Fatal("RPC did not start")
	}

	shutdownCtx, cancelShutdown := context.WithCancel(context.Background())
	cancelShutdown()
	if err := server.Shutdown(shutdownCtx); !errors.Is(err, context.Canceled) {
		t.Fatalf("expected canceled shutdown, got %v", err)
	}
	select {
	case err := <-callDone:
		if err == nil {
			t.Fatal("active RPC unexpectedly succeeded")
		}
	case <-ctx.Done():
		t.Fatal("active RPC did not stop")
	}
	select {
	case err := <-serveDone:
		if err != nil && !errors.Is(err, grpc.ErrServerStopped) {
			t.Fatal(err)
		}
	case <-ctx.Done():
		t.Fatal("server did not stop")
	}
}
