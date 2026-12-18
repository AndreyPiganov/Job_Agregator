package grpcserver_test

import (
	"context"
	"io"
	"log/slog"
	"net"
	"testing"
	"time"

	controller "vacancy_service/internal/controller/grpc"
	"vacancy_service/internal/entity"
	vacancyv1 "vacancy_service/internal/proto/vacancy/v1"
	"vacancy_service/internal/usecase"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	healthv1 "google.golang.org/grpc/health/grpc_health_v1"
	"google.golang.org/grpc/status"
	"google.golang.org/grpc/test/bufconn"
)

type vacancyStub struct {
	usecase.Vacancy
}

func (vacancyStub) GetByID(_ context.Context, id int64) (entity.Vacancy, error) {
	if id == 0 {
		return entity.Vacancy{}, status.Error(codes.Internal, "validation did not run")
	}
	return entity.Vacancy{ID: id, Title: "Go developer"}, nil
}

func TestRouterRegistersVacancyValidationAndHealth(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	options, err := controller.ServerOptions(logger)
	if err != nil {
		t.Fatal(err)
	}
	server := grpc.NewServer(options...)
	healthServer := controller.NewRouter(server, vacancyStub{}, logger)
	listener := bufconn.Listen(1 << 20)
	go func() { _ = server.Serve(listener) }()
	t.Cleanup(server.Stop)

	connection, err := grpc.NewClient("passthrough:///bufnet",
		grpc.WithTransportCredentials(insecure.NewCredentials()),
		grpc.WithContextDialer(func(context.Context, string) (net.Conn, error) { return listener.Dial() }),
	)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = connection.Close() })
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	healthClient := healthv1.NewHealthClient(connection)
	for _, service := range []string{"", vacancyv1.VacancyService_ServiceDesc.ServiceName} {
		response, err := healthClient.Check(ctx, &healthv1.HealthCheckRequest{Service: service})
		if err != nil || response.GetStatus() != healthv1.HealthCheckResponse_SERVING {
			t.Fatalf("health for %q: response=%v, error=%v", service, response, err)
		}
	}
	client := vacancyv1.NewVacancyServiceClient(connection)
	response, err := client.GetVacancy(ctx, &vacancyv1.GetVacancyRequest{Id: 42})
	if err != nil || response.GetVacancy().GetId() != 42 {
		t.Fatalf("GetVacancy: response=%v, error=%v", response, err)
	}
	_, err = client.GetVacancy(ctx, &vacancyv1.GetVacancyRequest{})
	if status.Code(err) != codes.InvalidArgument {
		t.Fatalf("expected validation error, got %v", err)
	}

	healthServer.Shutdown()
	healthResponse, err := healthClient.Check(ctx, &healthv1.HealthCheckRequest{
		Service: vacancyv1.VacancyService_ServiceDesc.ServiceName,
	})
	if err != nil || healthResponse.GetStatus() != healthv1.HealthCheckResponse_NOT_SERVING {
		t.Fatalf("shutdown health: response=%v, error=%v", healthResponse, err)
	}
}
