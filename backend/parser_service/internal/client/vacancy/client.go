package vacancy

import (
	"context"
	"fmt"
	"time"

	"parser_service/internal/entity"
	vacancyv1 "parser_service/internal/proto/vacancy/v1"
	"parser_service/internal/usecase"

	"google.golang.org/grpc"
)

type Client struct {
	client  vacancyv1.VacancyServiceClient
	timeout time.Duration
}

var _ usecase.VacancyWriter = (*Client)(nil)

func New(connection grpc.ClientConnInterface, timeout time.Duration) *Client {
	return &Client{client: vacancyv1.NewVacancyServiceClient(connection), timeout: timeout}
}

func (c *Client) WriteBatch(ctx context.Context, vacancies []entity.Vacancy) error {
	if len(vacancies) == 0 {
		return nil
	}
	request := &vacancyv1.BatchCreateVacanciesRequest{Vacancies: make([]*vacancyv1.CreateVacancyRequest, 0, len(vacancies))}
	for _, vacancy := range vacancies {
		request.Vacancies = append(request.Vacancies, &vacancyv1.CreateVacancyRequest{
			Title: vacancy.Title, Description: vacancy.Description, Salary: vacancy.Salary,
			SalaryFrom: vacancy.SalaryFrom, SalaryTo: vacancy.SalaryTo, Currency: vacancy.Currency, SalaryGross: vacancy.SalaryGross,
			WorkFormat: vacancy.WorkFormat, Experience: vacancy.Experience, Employment: vacancy.Employment,
			Link: vacancy.Link, City: vacancy.City, CompanyName: vacancy.CompanyName,
		})
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()
	if _, err := c.client.BatchCreateVacancies(ctx, request); err != nil {
		return fmt.Errorf("vacancy BatchCreateVacancies: %w", err)
	}
	return nil
}
