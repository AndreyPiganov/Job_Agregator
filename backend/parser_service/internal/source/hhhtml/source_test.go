package hhhtml

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"golang.org/x/net/html"
	"parser_service/internal/entity"
	"parser_service/internal/source/mapping"
)

// Synthetic fixtures exercise presentation contracts without storing source data.
const posting = `<html><script type="application/ld+json">{"@context":"https://schema.org","@type":"JobPosting","title":"Go developer","description":"<p>Build services</p>","hiringOrganization":{"name":"Example"},"jobLocation":{"address":{"addressLocality":"Москва"}},"baseSalary":{"currency":"RUR","value":{"minValue":0,"maxValue":200000,"unitText":"MONTH"}}}</script><div data-qa="vacancy-salary">до 200 000 ₽ на руки</div></html>`

func sourceForTest(t *testing.T, handler http.HandlerFunc) *Source {
	t.Helper()
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	s := New(Options{UserAgent: "JobAggregator-test", Query: "Go & SQL", Area: "1", MaxPages: 3, MaxVacancies: 20, Timeout: time.Second, Cooldown: time.Hour}, slog.New(slog.NewTextHandler(io.Discard, nil)))
	s.baseURL = server.URL
	return s
}

func TestFetchPagesMappingAndLimit(t *testing.T) {
	var paths []string
	s := sourceForTest(t, func(w http.ResponseWriter, r *http.Request) {
		paths = append(paths, r.URL.Path)
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		if r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" || r.UserAgent() != "JobAggregator-test" {
			t.Error("unexpected headers")
		}
		if r.URL.Path == "/search/vacancy" {
			if r.URL.Query().Get("text") != "Go & SQL" || r.URL.Query().Get("area") != "1" || r.URL.Query().Get("items_on_page") != "20" {
				t.Error("query mapping failed")
			}
			if r.URL.Query().Get("page") == "0" {
				fmt.Fprint(w, `<a data-qa="serp-item__title" href="https://hh.ru/vacancy/1?tracking=1">Go</a><a data-qa="serp-item__title" href="/vacancy/1">Duplicate</a><a data-qa="serp-item__title" href="https://evil.example/vacancy/2">External</a><a data-qa="serp-item__title" href="/vacancy/2">Gone</a><a data-qa="pager-next" href="/search/vacancy?page=1">Next</a>`)
			} else {
				fmt.Fprint(w, `<a data-qa="serp-item__title" href="/vacancy/3">Go</a><a data-qa="serp-item__title" href="/vacancy/4">Exceeds cap</a>`)
			}
			return
		}
		if r.URL.Path == "/vacancy/2" {
			w.WriteHeader(404)
			return
		}
		fmt.Fprint(w, posting)
	})
	s.options.MaxVacancies = 3
	var got []entity.Vacancy
	err := s.Fetch(context.Background(), func(v []entity.Vacancy) error { got = append(got, v...); return nil })
	if err != nil || len(got) != 2 || len(paths) != 5 {
		t.Fatalf("err=%v records=%d paths=%v", err, len(got), paths)
	}
	v := got[0]
	if v.Link != "https://hh.ru/vacancy/1" || v.Description != "Build services" || v.City != "Москва" || *v.Currency != "RUB" || *v.SalaryFrom != 0 || v.SalaryGross == nil || *v.SalaryGross {
		t.Fatalf("unexpected mapping: %+v", v)
	}
}

func TestEmitErrorStopsRequests(t *testing.T) {
	calls := 0
	s := sourceForTest(t, func(w http.ResponseWriter, r *http.Request) {
		calls++
		w.Header().Set("Content-Type", "text/html")
		if r.URL.Path == "/search/vacancy" {
			fmt.Fprint(w, `<a data-qa="serp-item__title" href="/vacancy/1"></a><a data-qa="serp-item__title" href="/vacancy/2"></a>`)
			return
		}
		fmt.Fprint(w, posting)
	})
	want := errors.New("writer failed")
	if err := s.Fetch(context.Background(), func([]entity.Vacancy) error { return want }); !errors.Is(err, want) || calls != 2 {
		t.Fatalf("err=%v calls=%d", err, calls)
	}
}

func TestRestrictionStopsSubsequentCycles(t *testing.T) {
	for _, test := range []struct {
		name     string
		status   int
		body     string
		redirect string
	}{
		{"forbidden", 403, "private response", ""}, {"unauthorized", 401, "private response", ""},
		{"captcha", 200, `<title>Подтвердите, что вы не робот</title><form action="/captcha"></form>`, ""},
		{"redirect", 302, "", "/account/login"},
	} {
		t.Run(test.name, func(t *testing.T) {
			calls := 0
			s := sourceForTest(t, func(w http.ResponseWriter, r *http.Request) {
				calls++
				w.Header().Set("Content-Type", "text/html")
				w.Header().Set("Location", test.redirect)
				w.WriteHeader(test.status)
				fmt.Fprint(w, test.body)
			})
			for i := 0; i < 2; i++ {
				err := s.Fetch(context.Background(), func([]entity.Vacancy) error { t.Fatal("unexpected emit"); return nil })
				if err == nil || strings.Contains(err.Error(), "private response") {
					t.Fatalf("unexpected error: %v", err)
				}
			}
			if calls != 1 || !s.suspended {
				t.Fatalf("restriction retried: %d", calls)
			}
		})
	}
}

func TestCooldownAndRetryAfterAcrossCycles(t *testing.T) {
	for _, header := range []string{"7200", time.Now().Add(2 * time.Hour).UTC().Format(http.TimeFormat), "999999999999999999999999", "invalid"} {
		t.Run(header, func(t *testing.T) {
			calls := 0
			s := sourceForTest(t, func(w http.ResponseWriter, r *http.Request) {
				calls++
				w.Header().Set("Retry-After", header)
				w.WriteHeader(429)
			})
			for i := 0; i < 2; i++ {
				if err := s.Fetch(context.Background(), func([]entity.Vacancy) error { return nil }); err == nil {
					t.Fatal("rate limit accepted")
				}
			}
			if calls != 1 {
				t.Fatalf("rate limit retried: %d", calls)
			}
			if !s.suspended && time.Until(s.blockedUntil) < 119*time.Minute {
				t.Fatal("Retry-After shortened")
			}
		})
	}
}

func TestHTTPBoundsAndRedirects(t *testing.T) {
	for _, test := range []struct {
		name, body, contentType string
		status                  int
	}{
		{"large", strings.Repeat("x", maxBodySize+1), "text/html", 200},
		{"non-html", `{"private":true}`, "application/json", 200},
		{"server-error", "private response", "text/html", 503},
		{"redirect", "private response", "text/html", 302},
	} {
		t.Run(test.name, func(t *testing.T) {
			calls := 0
			s := sourceForTest(t, func(w http.ResponseWriter, r *http.Request) {
				calls++
				w.Header().Set("Content-Type", test.contentType)
				w.Header().Set("Location", "http://127.0.0.1:1/private")
				w.WriteHeader(test.status)
				fmt.Fprint(w, test.body)
			})
			for i := 0; i < 2; i++ {
				if err := s.Fetch(context.Background(), func([]entity.Vacancy) error { return nil }); err == nil || strings.Contains(err.Error(), "private response") {
					t.Fatalf("unexpected error: %v", err)
				}
			}
			if calls != 1 {
				t.Fatal("unsafe retry")
			}
		})
	}
}

func TestRequestSpacingAndCancellation(t *testing.T) {
	var arrivals []time.Time
	s := sourceForTest(t, func(w http.ResponseWriter, r *http.Request) {
		arrivals = append(arrivals, time.Now())
		w.Header().Set("Content-Type", "text/html")
		fmt.Fprint(w, `<div data-qa="vacancy-serp__vacancy-not-found"></div>`)
	})
	s.options.Delay = 30 * time.Millisecond
	for i := 0; i < 2; i++ {
		if err := s.Fetch(context.Background(), func([]entity.Vacancy) error { return nil }); err != nil {
			t.Fatal(err)
		}
	}
	if arrivals[1].Sub(arrivals[0]) < s.options.Delay {
		t.Fatal("requests too close")
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Millisecond)
	defer cancel()
	if err := s.Fetch(ctx, func([]entity.Vacancy) error { return nil }); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("cancellation lost: %v", err)
	}
	if len(arrivals) != 2 {
		t.Fatal("request sent after cancellation")
	}
}

func TestParseStructuredDataVariants(t *testing.T) {
	for _, test := range []struct {
		name, body string
		wantErr    bool
	}{
		{"salary-range", posting, false},
		{"missing-salary", `<script type="application/ld+json">{"@graph":[{"@type":"WebSite"},{"@type":["JobPosting"],"title":"Go","description":"Build","hiringOrganization":{"name":"Example"}}]}</script>`, false},
		{"hourly", strings.Replace(posting, `"MONTH"`, `"HOUR"`, 1), true},
		{"unknown-period", strings.Replace(posting, `"MONTH"`, `""`, 1), true},
		{"identity-mismatch", strings.Replace(posting, `"title":`, `"url":"https://hh.ru/vacancy/99","title":`, 1), true},
		{"missing-structured-data", `<h1 data-qa="vacancy-title">Go</h1>`, true},
		{"invalid-json", `<script type="application/ld+json">{bad}</script>`, true},
		{"inverted-salary", strings.Replace(posting, `"minValue":0`, `"minValue":300000`, 1), true},
	} {
		t.Run(test.name, func(t *testing.T) {
			doc, _ := html.Parse(strings.NewReader(test.body))
			v, err := parseVacancy(doc, "1")
			if err == nil {
				v, err = mapping.Normalize(v)
			}
			if (err != nil) != test.wantErr {
				t.Fatalf("got error %v", err)
			}
			if test.name == "missing-salary" && (v.SalaryFrom != nil || v.SalaryTo != nil || v.Currency != nil || v.SalaryGross != nil || v.City != "") {
				t.Fatal("invented absent fields")
			}
		})
	}
}

func TestSearchDoesNotTreatMarkupChangeAsEmpty(t *testing.T) {
	doc, _ := html.Parse(strings.NewReader(`<html><h1>New markup</h1></html>`))
	if _, _, err := parseSearch(doc); err == nil {
		t.Fatal("unknown markup reported as empty search")
	}
	for _, link := range []string{"http://hh.ru/vacancy/1", "https://hh.ru.evil.example/vacancy/1", "https://hh.ru:443/vacancy/1", "https://user@hh.ru/vacancy/1", "/vacancy/../1", "javascript:alert(1)"} {
		if vacancyID(link) != "" {
			t.Fatalf("unsafe link accepted: %s", link)
		}
	}
	doc, _ = html.Parse(strings.NewReader(`<script src="/captcha-library.js"></script><h1>Go</h1>`))
	if restricted(doc) {
		t.Fatal("passive library mistaken for active challenge")
	}
}
