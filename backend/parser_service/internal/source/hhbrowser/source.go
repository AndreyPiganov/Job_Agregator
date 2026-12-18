package hhbrowser

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"parser_service/internal/entity"
	"parser_service/internal/usecase"
)

// Source парсит вакансии через hh_browser_service.
type Source struct {
	baseURL    string
	token      string
	storageState string
	query      string
	area       string
	maxPages   int
	pageSize   int
	client     *http.Client
	logger     *slog.Logger
}

var _ usecase.Source = (*Source)(nil)

func New(baseURL, token, storageState, query, area string, maxPages, pageSize int, timeout time.Duration, logger *slog.Logger) *Source {
	return &Source{
		baseURL:      strings.TrimRight(baseURL, "/"),
		token:        token,
		storageState: storageState,
		query:        query,
		area:         area,
		maxPages:     maxPages,
		pageSize:     pageSize,
		client: &http.Client{
			Timeout: timeout,
		},
		logger: logger,
	}
}

func (*Source) Name() string { return "hh_browser" }

type vacanciesRequest struct {
	StorageState string `json:"storage_state"`
	Query        string `json:"query,omitempty"`
	Area         string `json:"area,omitempty"`
	MaxPages     int    `json:"max_pages"`
	PerPage      int    `json:"per_page"`
}

type vacancyResponse struct {
	ID          string  `json:"id"`
	Link        string  `json:"link"`
	Title       string  `json:"title"`
	CompanyName string  `json:"company_name"`
	City        string  `json:"city"`
	Description string  `json:"description"`
	SalaryFrom  *float64 `json:"salary_from,omitempty"`
	SalaryTo    *float64 `json:"salary_to,omitempty"`
	Currency    *string `json:"currency,omitempty"`
}

type vacanciesResponse struct {
	Vacancies []vacancyResponse `json:"vacancies"`
	Complete  bool              `json:"complete"`
}

func (s *Source) Fetch(ctx context.Context, emit func([]entity.Vacancy) error) error {
	if s.storageState == "" {
		return fmt.Errorf("hh_browser source requires storage_state")
	}

	reqBody := vacanciesRequest{
		StorageState: s.storageState,
		Query:        s.query,
		Area:         s.area,
		MaxPages:     s.maxPages,
		PerPage:      s.pageSize,
	}

	jsonData, err := json.Marshal(reqBody)
	if err != nil {
		return fmt.Errorf("marshal request: %w", err)
	}

	req, err := http.NewRequestWithContext(ctx, "POST", s.baseURL+"/vacancies", bytes.NewReader(jsonData))
	if err != nil {
		return fmt.Errorf("create request: %w", err)
	}

	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+s.token)

	resp, err := s.client.Do(req)
	if err != nil {
		return fmt.Errorf("fetch vacancies: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		return fmt.Errorf("hh_browser_service returned %d: %s", resp.StatusCode, string(body))
	}

	var data vacanciesResponse
	if err := json.NewDecoder(resp.Body).Decode(&data); err != nil {
		return fmt.Errorf("decode response: %w", err)
	}

	s.logger.Info("fetched vacancies from hh_browser", "count", len(data.Vacancies))

	vacancies := make([]entity.Vacancy, 0, len(data.Vacancies))
	for _, v := range data.Vacancies {
		if v.Link == "" || v.Title == "" {
			continue
		}

		vacancy := entity.Vacancy{
			Title:       v.Title,
			Description: v.Description,
			Link:        v.Link,
			City:        v.City,
			CompanyName: v.CompanyName,
			SalaryFrom:  v.SalaryFrom,
			SalaryTo:    v.SalaryTo,
			Currency:    v.Currency,
		}

		vacancies = append(vacancies, vacancy)
	}

	return emit(vacancies)
}
