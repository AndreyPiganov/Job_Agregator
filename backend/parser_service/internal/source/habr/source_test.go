package habr

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"testing"
	"time"

	"parser_service/internal/entity"
)

type roundTrip func(*http.Request) (*http.Response, error)

func (f roundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func fixture(t *testing.T, response func(*http.Request) (int, string)) *Source {
	s := New("test", "", time.Second, time.Second, 0, slog.Default())
	s.delay = 0
	s.client.Transport = roundTrip(func(req *http.Request) (*http.Response, error) {
		if req.URL.Host != "career.habr.com" || req.URL.Scheme != "https" {
			t.Error("unexpected host")
		}
		status, body := response(req)
		return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(body)), Header: http.Header{"Content-Type": {"text/html"}}}, nil
	})
	return s
}

const job = `<script type="application/ld+json">{"@type":"JobPosting","title":"QA","hiringOrganization":{"name":"Example"},"jobLocation":[{"address":"Москва"}],"description":"<p>Test &amp; debug</p><style>hidden</style>","baseSalary":{"currency":"RUR","value":{"minValue":40000,"unitText":"MONTH"}}}</script>`
const cardHTML = `<div class="vacancy-card"><time datetime="v1"></time><a class="vacancy-card__title-link" href="/vacancies/1"></a></div>`

func TestCrawlAndAck(t *testing.T) {
	calls := 0
	s := fixture(t, func(r *http.Request) (int, string) {
		if r.URL.Path == "/vacancies" {
			switch r.URL.Query().Get("page") {
			case "1":
				return 200, cardHTML + strings.Replace(cardHTML, "/vacancies/1", "https://invalid.example", 1) + `<a rel="next" href="https://invalid.example"></a>`
			case "2":
				return 200, cardHTML + strings.Replace(cardHTML, "/vacancies/1", "/vacancies/2", 1)
			}
		}
		calls++
		switch r.URL.Path {
		case "/vacancies/1":
			return 200, job
		case "/vacancies/2":
			return 200, strings.Replace(job, "MONTH", "YEAR", 1)
		}
		t.Errorf("unexpected URL %s", r.URL)
		return 500, ""
	})
	ctx := context.Background()
	if err := s.Fetch(ctx, func([]entity.Vacancy) error { return errors.New("db error") }); err == nil {
		t.Fatal("expected writer error")
	}
	var rows []entity.Vacancy
	for range 2 {
		if err := s.Fetch(ctx, func(v []entity.Vacancy) error { rows = append(rows, v...); return nil }); err != nil {
			t.Fatal(err)
		}
	}
	if calls != 3 || len(rows) != 2 || rows[0].City != "Москва" || rows[0].Description != "Test & debug" || rows[0].CompanyName != "Example" || rows[0].Currency == nil || *rows[0].Currency != "RUB" || rows[1].SalaryFrom != nil || rows[1].Link != origin+"/vacancies/2" {
		t.Fatalf("calls=%d rows=%+v", calls, rows)
	}
}

func TestBlocked(t *testing.T) {
	calls := 0
	s := fixture(t, func(*http.Request) (int, string) { calls++; return 403, "" })
	for range 2 {
		if !errors.Is(s.Fetch(context.Background(), nil), ErrBlocked) {
			t.Error("expected stop")
		}
	}
	if calls != 1 {
		t.Error("repeated blocked request")
	}
}
