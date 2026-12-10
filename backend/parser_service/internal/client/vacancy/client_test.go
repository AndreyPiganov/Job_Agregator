package vacancy

import (
	"context"
	"net"
	"testing"
	"time"

	"parser_service/internal/entity"
	vacancyv1 "parser_service/internal/proto/vacancy/v1"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/status"
	"google.golang.org/grpc/test/bufconn"
)

type vacancyServer struct {
	vacancyv1.UnimplementedVacancyServiceServer
	batch func(context.Context, *vacancyv1.BatchCreateVacanciesRequest) (*vacancyv1.BatchCreateVacanciesResponse, error)
}

func (s vacancyServer) BatchCreateVacancies(ctx context.Context, req *vacancyv1.BatchCreateVacanciesRequest) (*vacancyv1.BatchCreateVacanciesResponse, error) {
	return s.batch(ctx, req)
}

func newTestClient(t *testing.T, handler vacancyServer, timeout time.Duration) *Client {
	t.Helper()
	listener := bufconn.Listen(1 << 20)
	server := grpc.NewServer()
	vacancyv1.RegisterVacancyServiceServer(server, handler)
	go func() { _ = server.Serve(listener) }()
	t.Cleanup(server.Stop)
	connection, err := grpc.NewClient("passthrough:///bufnet", grpc.WithTransportCredentials(insecure.NewCredentials()), grpc.WithContextDialer(func(ctx context.Context, _ string) (net.Conn, error) { return listener.DialContext(ctx) }))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = connection.Close() })
	return New(connection, timeout)
}

func TestWriteBatchMapsAllFieldsAndPropagatesDeadline(t *testing.T) {
	requests := make(chan *vacancyv1.BatchCreateVacanciesRequest, 1)
	client := newTestClient(t, vacancyServer{batch: func(ctx context.Context, req *vacancyv1.BatchCreateVacanciesRequest) (*vacancyv1.BatchCreateVacanciesResponse, error) {
		if _, ok := ctx.Deadline(); !ok {
			t.Error("RPC has no deadline")
		}
		requests <- req
		return &vacancyv1.BatchCreateVacanciesResponse{}, nil
	}}, time.Second)
	input := entity.Vacancy{Title: "Go", Description: "Backend", Salary: floatPtr(123), Link: "https://example.com/jobs/1", City: "Moscow", CompanyName: "Example"}
	if err := client.WriteBatch(context.Background(), []entity.Vacancy{input}); err != nil {
		t.Fatal(err)
	}
	req := <-requests
	if len(req.Vacancies) != 1 {
		t.Fatalf("got %d vacancies", len(req.Vacancies))
	}
	v := req.Vacancies[0]
	if v.Title != input.Title || v.Description != input.Description || v.GetSalary() != *input.Salary || v.Link != input.Link || v.City != input.City || v.CompanyName != input.CompanyName {
		t.Fatalf("incorrect mapping: %v", v)
	}
}

func TestWriteBatchPreservesGRPCError(t *testing.T) {
	client := newTestClient(t, vacancyServer{batch: func(context.Context, *vacancyv1.BatchCreateVacanciesRequest) (*vacancyv1.BatchCreateVacanciesResponse, error) {
		return nil, status.Error(codes.InvalidArgument, "invalid vacancy")
	}}, time.Second)
	if err := client.WriteBatch(context.Background(), []entity.Vacancy{{}}); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("got %v", err)
	}
}

func TestWriteBatchDeadline(t *testing.T) {
	client := newTestClient(t, vacancyServer{batch: func(ctx context.Context, _ *vacancyv1.BatchCreateVacanciesRequest) (*vacancyv1.BatchCreateVacanciesResponse, error) {
		<-ctx.Done()
		return nil, ctx.Err()
	}}, 20*time.Millisecond)
	if err := client.WriteBatch(context.Background(), []entity.Vacancy{{}}); status.Code(err) != codes.DeadlineExceeded {
		t.Fatalf("got %v", err)
	}
}

func TestWriteBatchEmptyDoesNotCallGRPC(t *testing.T) {
	if err := (&Client{}).WriteBatch(context.Background(), nil); err != nil {
		t.Fatal(err)
	}
}

func TestWriteBatchPreservesOptionalSalary(t *testing.T) {
	requests := make(chan *vacancyv1.BatchCreateVacanciesRequest, 1)
	client := newTestClient(t, vacancyServer{batch: func(_ context.Context, req *vacancyv1.BatchCreateVacanciesRequest) (*vacancyv1.BatchCreateVacanciesResponse, error) {
		requests <- req
		return &vacancyv1.BatchCreateVacanciesResponse{}, nil
	}}, time.Second)
	currency, gross := "RUB", false
	if err := client.WriteBatch(context.Background(), []entity.Vacancy{{}, {SalaryFrom: floatPtr(0), SalaryTo: floatPtr(200), Currency: &currency, SalaryGross: &gross}}); err != nil {
		t.Fatal(err)
	}
	req := <-requests
	if req.Vacancies[0].Salary != nil || req.Vacancies[0].SalaryFrom != nil || req.Vacancies[0].Currency != nil {
		t.Fatal("missing salary converted to a value")
	}
	pay := req.Vacancies[1]
	if pay.Salary != nil || pay.SalaryFrom == nil || pay.GetSalaryFrom() != 0 || pay.GetSalaryTo() != 200 || pay.GetCurrency() != "RUB" || pay.SalaryGross == nil || pay.GetSalaryGross() {
		t.Fatalf("optional fields lost: %v", pay)
	}
}

func floatPtr(value float64) *float64 { return &value }
