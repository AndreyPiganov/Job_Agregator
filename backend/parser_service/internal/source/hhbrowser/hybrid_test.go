package hhbrowser

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"parser_service/internal/entity"
	"parser_service/internal/source/hhhtml"
)

type roundTrip func(*http.Request) (*http.Response, error)

func (f roundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func response(code int, body string) *http.Response {
	return &http.Response{StatusCode: code, Header: http.Header{"Content-Type": {"text/html; charset=utf-8"}}, Body: io.NopCloser(strings.NewReader(body))}
}
func sample(t *testing.T, html func(*http.Request) *http.Response, browser func(*http.Request) string) *Source {
	t.Helper()
	s := NewHybrid("http://browser.test", "internal", "", time.Minute, time.Second, time.Hour, slog.Default())
	s.direct.web = hhhtml.NewPublicClient(hhhtml.Options{Timeout: time.Minute}, roundTrip(func(req *http.Request) (*http.Response, error) {
		if req.Method != "GET" || req.Header.Get("Authorization") != "" || req.Header.Get("Cookie") != "" || req.URL.Scheme != "https" {
			t.Error("unexpected public request")
		}
		return html(req), nil
	}))
	s.client.Transport = roundTrip(func(req *http.Request) (*http.Response, error) {
		if browser == nil {
			t.Error("unexpected Playwright call")
			return response(500, ""), nil
		}
		if req.URL.Host != "browser.test" || req.URL.Path != "/vacancies" || req.Method != "POST" {
			t.Error("unexpected browser route")
		}
		return response(200, browser(req)), nil
	})
	return s
}

const exampleSearch = `<template id="HH-Lux-InitialState">{
 "vacancySearchResult":{"totalResults":201,"paging":{"next":{"disabled":false}},"vacancies":[
 {"vacancyId":42,"name":"Go &amp; SQL","company":{"name":"Office"},"area":{"path":".113.2.","name":"Москва"},
 "publicationTime":{"@timestamp":1700000000},"lastChangeTime":{"@timestamp":1700001000},
 "professionalRoleIds":[{"professionalRoleId":[96,"97"]}],"compensation":{"mode":"MONTH","from":50000,"currencyCode":"RUR","gross":false}},
 {"vacancyId":"43","name":"Dev","company":{"name":"A"},"professionalRoleIds":[{"professionalRoleId":99}],
 "compensation":{"mode":"HOUR","from":100}}]},
 "professionalRoleTree":{"items":[{"text":"Информационные технологии","items":[{"id":"96"},{"id":97}]}]},
 "searchClusters":{"area":{"groups":{"40":{}}}}}</template>`

func TestHybridSearch(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		start := time.Now()
		s := sample(t, func(r *http.Request) *http.Response {
			q := r.URL.Query()
			if r.URL.Path != "/search/vacancy" || q.Get("page") != "2" || q.Get("items_on_page") != "100" || q.Get("search_period") != "1" || q.Get("text") != "C++" || q.Get("area") != "2" || strings.Join(q["professional_role"], ",") != "96,97" {
				t.Error("search filters lost")
			}
			if r.URL.Host == "hh.ru" {
				resp := response(302, "")
				resp.Header.Set("Location", "https://spb.hh.ru"+r.URL.RequestURI())
				return resp
			}
			if r.URL.Host != "spb.hh.ru" || time.Since(start) < time.Second {
				t.Error("bad regional redirect")
			}
			return response(200, exampleSearch)
		}, nil)
		page := s.Directory(Segment{Page: 2, Fresh: true, Query: "C++", Area: "2", Roles: []string{"96", "97"}})
		if err := page.Fetch(t.Context(), nil); err != nil {
			t.Fatal(err)
		}
		r := page.Result
		if len(r.Cards) != 2 || r.Total != 201 || !r.Next || len(r.Groups) != 1 || len(r.Areas) != 2 || r.Cards[1].From != nil {
			t.Fatalf("%+v", r)
		}
		c := r.Cards[0]
		if c.Title != "Go & SQL" || c.ID != "42" || c.Changed != 1700001000 || c.Published != 1700000000 || c.From == nil || *c.From != 50000 || c.Gross == nil || *c.Gross || strings.Join(c.Roles, ",") != "96,97" {
			t.Fatalf("%+v", c)
		}
	})
}

func TestHybridSelectiveFallback(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		calls := 0
		s := sample(t, func(r *http.Request) *http.Response {
			switch r.URL.Path {
			case "/vacancy/1":
				return response(200, `<script type="application/ld+json">{"@type":"JobPosting","description":"<p>Build APIs</p>"}</script>`)
			case "/vacancy/2":
				return response(200, "<main></main>")
			case "/vacancy/3":
				return response(404, "")
			case "/vacancy/4":
				return response(200, `<div data-qa="vacancy-description">Write <b>tests</b></div>`)
			default:
				return response(200, "<div></div>")
			}
		}, func(req *http.Request) string {
			calls++
			var body struct {
				IDs    []string
				Public bool `json:"public_search"`
			}
			if json.NewDecoder(req.Body).Decode(&body) != nil || !body.Public {
				t.Error("not a public request")
			}
			if calls == 1 {
				return `{"cards":[],"limit":2000}`
			}
			if strings.Join(body.IDs, ",") != "2" {
				t.Error("unexpected fallback IDs", body.IDs)
			}
			return `{"details":[{"ID":"2","description":"browser text"}]}`
		})
		if err := s.Page(Segment{}).Fetch(t.Context(), nil); err != nil {
			t.Fatal(err)
		}
		cards := []Card{}
		for _, id := range []string{"1", "2", "3", "4"} {
			cards = append(cards, Card{ID: id, Title: "QA", Company: "A"})
		}
		var rows []entity.Vacancy
		err := s.Batch(cards).Fetch(t.Context(), func(v []entity.Vacancy) error { rows = v; return nil })
		if err != nil || calls != 2 || len(rows) != 3 || rows[0].Description != "Build APIs" || rows[1].Description != "browser text" || rows[2].Description != "Write tests" {
			t.Fatalf("calls=%d rows=%v err=%v", calls, rows, err)
		}
	})
}

func TestNoFallbackForAccessOrCooldown(t *testing.T) {
	for _, test := range []struct {
		code      int
		body, loc string
		want      error
	}{
		{401, "", "", ErrBlocked}, {403, "", "", ErrBlocked}, {200, "<title>Captcha</title>", "", ErrBlocked},
		{302, "", "https://hh.ru/account/login", ErrBlocked}, {302, "", "https://evil.example/search/vacancy", ErrBlocked},
		{429, "", "", hhhtml.ErrCooling}, {503, "", "", hhhtml.ErrCooling},
	} {
		synctest.Test(t, func(t *testing.T) {
			calls := 0
			s := sample(t, func(*http.Request) *http.Response {
				calls++
				r := response(test.code, test.body)
				r.Header.Set("Location", test.loc)
				r.Header.Set("Retry-After", "7200")
				return r
			}, nil)
			for range 2 {
				if err := s.Page(Segment{}).Fetch(t.Context(), nil); !errors.Is(err, test.want) {
					t.Errorf("status %d got %v", test.code, err)
				}
				time.Sleep(time.Hour)
			}
			if calls != 1 {
				t.Errorf("unexpected retries %d", calls)
			}
		})
	}
}

func TestRestrictedVacancyDoesNotStopBatch(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		calls := 0
		s := sample(t, func(r *http.Request) *http.Response {
			calls++
			switch r.URL.Path {
			case "/vacancy/2":
				return response(403, "")
			case "/vacancy/3":
				return response(200, "<h1>У вас нет доступа к этой вакансии</h1>")
			default:
				return response(200, `<div data-qa="vacancy-description">Go</div>`)
			}
		}, nil)
		var cards []Card
		for _, id := range []string{"1", "2", "3", "4"} {
			cards = append(cards, Card{ID: id, Company: "ABC", Title: "Dev"})
		}
		b := s.Batch(cards)
		var rows []entity.Vacancy
		err := b.Fetch(t.Context(), func(v []entity.Vacancy) error { rows = v; return nil })
		if err != nil || calls != 4 || len(rows) != 2 || rows[1].Link != "https://hh.ru/vacancy/4" || !b.Result.Details[1].Restricted || !b.Result.Details[2].Restricted {
			t.Fatal(err, calls, rows, b.Result)
		}
	})
}

func TestCheckAccess(t *testing.T) {
	for _, tc := range []struct {
		code      int
		body      string
		want      error
		scheduled bool
	}{
		{403, "", ErrBlocked, true},
		{403, "<title>Captcha</title>", ErrBlocked, false},
		{200, "<title>Captcha</title>", ErrBlocked, false},
		{401, "", ErrBlocked, false},
		{429, "", hhhtml.ErrCooling, false},
		{200, "<main>loading</main>", hhhtml.ErrMarkup, false},
	} {
		calls := 0
		s := sample(t, func(r *http.Request) *http.Response {
			calls++
			if r.URL.Path != "/vacancy/42" {
				t.Fatal("unexpected route")
			}
			res := response(tc.code, tc.body)
			res.Header.Set("Retry-After", "7200")
			return res
		}, nil)
		retryAt, err := s.CheckAccess(t.Context(), "/vacancy/42", Segment{})
		var denied *hhhtml.Forbidden
		if !errors.Is(err, tc.want) || errors.As(err, &denied) != tc.scheduled || calls != 1 {
			t.Errorf("%+v: %v calls=%d", tc, err, calls)
		}
		if (tc.scheduled || tc.code == 429) && time.Until(retryAt) < 119*time.Minute {
			t.Error("shortened Retry-After")
		}
	}
}

func TestHybridPacing(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var mu sync.Mutex
		var starts []time.Time
		s := sample(t, func(*http.Request) *http.Response {
			mu.Lock()
			starts = append(starts, time.Now())
			mu.Unlock()
			time.Sleep(2500 * time.Millisecond)
			return response(200, exampleSearch)
		}, nil)
		var wg sync.WaitGroup
		for range 4 {
			wg.Go(func() {
				if err := s.Page(Segment{}).Fetch(context.Background(), nil); err != nil {
					t.Error(err)
				}
			})
		}
		wg.Wait()
		if len(starts) != 4 {
			t.Fatal(len(starts))
		}
		for i := 1; i < len(starts); i++ {
			if starts[i].Sub(starts[i-1]) != time.Second {
				t.Error("expected concurrent requests with one global interval", starts)
			}
		}
	})
}

func TestBrowserReportsCaptcha(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		calls := 0
		s := sample(t, func(*http.Request) *http.Response { return response(200, "<main></main>") }, nil)
		s.client.Transport = roundTrip(func(*http.Request) (*http.Response, error) {
			calls++
			return response(502, `{"reason":"captcha","status":403}`), nil
		})
		err := s.Page(Segment{}).Fetch(t.Context(), nil)
		if !errors.Is(err, ErrBlocked) || !strings.Contains(err.Error(), "captcha") || calls != 1 {
			t.Fatal(err, calls)
		}
	})
}
func TestBrowserBusyRetries(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		calls := 0
		s := sample(t, func(*http.Request) *http.Response { return response(200, "<main></main>") }, nil)
		s.client.Transport = roundTrip(func(*http.Request) (*http.Response, error) {
			calls++
			if calls < 3 {
				return response(503, "{}"), nil
			}
			return response(200, `{"cards":[],"limit":2000}`), nil
		})
		err := s.Page(Segment{}).Fetch(t.Context(), nil)
		if err != nil || calls != 3 {
			t.Fatal(err, calls)
		}
	})
}
