package grpcserver

import (
	"fmt"
	"log/slog"

	v1 "vacancy_service/internal/controller/grpc/v1"
	vacancyv1 "vacancy_service/internal/proto/vacancy/v1"
	"vacancy_service/internal/usecase"

	"buf.build/go/protovalidate"
	protovalidatemiddleware "github.com/grpc-ecosystem/go-grpc-middleware/v2/interceptors/protovalidate"
	"google.golang.org/grpc"
	"google.golang.org/grpc/health"
	healthv1 "google.golang.org/grpc/health/grpc_health_v1"
)

func ServerOptions(logger *slog.Logger) ([]grpc.ServerOption, error) {
	validator, err := protovalidate.New()
	if err != nil {
		return nil, fmt.Errorf("configure Protovalidate: %w", err)
	}
	return []grpc.ServerOption{
		grpc.ChainUnaryInterceptor(
			UnaryServerInterceptor(logger),
			protovalidatemiddleware.UnaryServerInterceptor(validator),
		),
	}, nil
}

// NewRouter registers the versioned API and the standard health service.
// The caller marks the health service as not serving before stopping the server.
func NewRouter(server *grpc.Server, vacancies usecase.Vacancy, logger *slog.Logger) *health.Server {
	vacancyv1.RegisterVacancyServiceServer(server, v1.NewServer(vacancies, logger))

	healthServer := health.NewServer()
	healthv1.RegisterHealthServer(server, healthServer)
	healthServer.SetServingStatus("", healthv1.HealthCheckResponse_SERVING)
	healthServer.SetServingStatus(vacancyv1.VacancyService_ServiceDesc.ServiceName, healthv1.HealthCheckResponse_SERVING)
	return healthServer
}
