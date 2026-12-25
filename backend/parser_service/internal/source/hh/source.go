package hh

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"strconv"
	"strings"

	"parser_service/internal/entity"
	"parser_service/internal/source/httpjson"
	"parser_service/internal/source/mapping"
	"parser_service/internal/usecase"
)

type Source struct {
	client               *httpjson.Client
	baseURL, query, area string
	maxPages, pageSize   int
	logger               *slog.Logger
}

var _ usecase.Source = (*Source)(nil)

func New(client *httpjson.Client, baseURL, query, area string, maxPages, pageSize int, logger *slog.Logger) *Source {
	return &Source{client: client, baseURL: strings.TrimRight(baseURL, "/"), query: query, area: area, maxPages: maxPages, pageSize: pageSize, logger: logger}
}
func (*Source) Name() string { return "hh" }

type salary struct {
	From, To *float64
	Currency string
	Gross    *bool
	Mode     *struct{ ID string }
}
type vacancy struct {
	ID                string
	Name, Description string
	Archived          bool
	Area              struct{ Name string }
	Employer          struct{ Name string }
	Salary            *salary
	SalaryRange       *salary `json:"salary_range"`
	Experience        *struct{ ID, Name string }
	Employment        *struct{ ID, Name string }
	Schedule          *struct{ ID, Name string }
	WorkFormat        []struct{ ID, Name string } `json:"work_format"`
}

func (s *Source) Fetch(ctx context.Context, emit func([]entity.Vacancy) error) error {
	for page := 0; page < s.maxPages; page++ {
		params := url.Values{"page": {strconv.Itoa(page)}, "per_page": {strconv.Itoa(s.pageSize)}, "order_by": {"publication_time"}}
		if s.query != "" {
			params.Set("text", s.query)
		}
		if s.area != "" {
			params.Set("area", s.area)
		}
		var result struct {
			Items []struct{ ID string }
			Pages *int
		}
		if err := s.client.Get(ctx, s.baseURL+"/vacancies?"+params.Encode(), &result); err != nil {
			return err
		}
		if result.Pages == nil || result.Items == nil {
			return fmt.Errorf("HH search response is missing pages/items")
		}
		if len(result.Items) == 0 {
			return nil
		}
		batch := make([]entity.Vacancy, 0, len(result.Items))
		for _, item := range result.Items {
			if _, err := strconv.ParseUint(item.ID, 10, 64); err != nil {
				return fmt.Errorf("HH returned invalid vacancy id")
			}
			var detail vacancy
			if err := s.client.Get(ctx, s.baseURL+"/vacancies/"+item.ID, &detail); err != nil {
				var statusErr *httpjson.StatusError
				if errors.As(err, &statusErr) && (statusErr.Code == 404 || statusErr.Code == 410) {
					continue
				}
				return err
			}
			if detail.ID != item.ID {
				return fmt.Errorf("HH detail id does not match search result")
			}
			if detail.Archived {
				continue
			}
			normalized, err := mapVacancy(detail)
			if err != nil {
				s.logger.WarnContext(ctx, "skipping incompatible source vacancy", "source", s.Name(), "id", item.ID, "reason", err)
				continue
			}
			batch = append(batch, normalized)
		}
		if len(batch) > 0 {
			if err := emit(batch); err != nil {
				return err
			}
		}
		if page+1 >= *result.Pages {
			return nil
		}
	}
	s.logger.InfoContext(ctx, "source page limit reached", "source", s.Name(), "max_pages", s.maxPages)
	return nil
}

func mapVacancy(v vacancy) (entity.Vacancy, error) {
	result := entity.Vacancy{Title: v.Name, Description: v.Description, CompanyName: v.Employer.Name, City: v.Area.Name, Link: "https://hh.ru/vacancy/" + v.ID}
	pay := v.Salary
	if v.SalaryRange != nil {
		pay = v.SalaryRange
		if pay.Mode == nil || pay.Mode.ID != "MONTH" {
			return entity.Vacancy{}, fmt.Errorf("non-monthly salary is not supported")
		}
	}
	if pay != nil {
		result.SalaryFrom, result.SalaryTo, result.Currency, result.SalaryGross = pay.From, pay.To, &pay.Currency, pay.Gross
	}
	if v.Experience != nil {
		result.Experience = mapping.NormalizeExperience(v.Experience.ID)
	}
	if v.Employment != nil {
		result.Employment = mapping.NormalizeEmployment(v.Employment.ID)
	}
	for _, wf := range v.WorkFormat {
		if norm := mapping.NormalizeWorkFormat(wf.ID); norm != nil {
			if *norm == "hybrid" || result.WorkFormat == nil || *norm == "remote" {
				result.WorkFormat = norm
			}
		}
	}
	if result.WorkFormat == nil && v.Schedule != nil {
		result.WorkFormat = mapping.NormalizeWorkFormat(v.Schedule.ID)
	}
	return mapping.Normalize(result)
}
