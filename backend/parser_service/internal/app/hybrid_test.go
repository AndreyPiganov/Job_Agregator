package app

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/redis/go-redis/v9"
	"parser_service/config"
	"parser_service/internal/entity"
	hh "parser_service/internal/source/hhbrowser"
)

type offlineTransport func(*http.Request) (*http.Response, error)

func (f offlineTransport) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }

type catalog struct{ rows []entity.Vacancy }

func (c *catalog) WriteBatch(_ context.Context, rows []entity.Vacancy) error {
	c.rows = append(c.rows, rows...)
	return nil
}

// Run only in a dedicated empty test DB, with no external HTTP traffic.
func TestHybridQueue(t *testing.T) {
	addr := os.Getenv("TEST_DISPOSABLE_REDIS")
	if addr == "" {
		t.Skip("requires disposable Redis")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	db := redis.NewClient(&redis.Options{Addr: addr, DB: 2})
	defer db.Close()
	if count, err := db.DBSize(ctx).Result(); err != nil || count != 0 {
		t.Fatal("expected an empty DB", err)
	}

	original := http.DefaultTransport
	defer func() { http.DefaultTransport = original }()
	calls := 0
	http.DefaultTransport = offlineTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		var body string
		switch r.URL.Host + r.URL.Path {
		case "hh.ru/search/vacancy":
			body = `<template id="HH-Lux-InitialState">{"vacancySearchResult":{"totalResults":3,"vacancies":[{"vacancyId":"33","name":"Dev","company":{"name":"Restricted"},"publicationTime":{"@timestamp":101}},{"vacancyId":"11","name":"Backend","company":{"name":"Alpha"},"publicationTime":{"@timestamp":100}},{"vacancyId":"22","name":"QA","company":{"name":"Beta"},"publicationTime":{"@timestamp":99}}]}}</template>`
		case "hh.ru/vacancy/33":
			return &http.Response{StatusCode: 403, Body: io.NopCloser(strings.NewReader("")), Header: http.Header{}}, nil
		case "hh.ru/vacancy/11":
			body = `<div data-qa="vacancy-description">Go services</div>`
		case "hh.ru/vacancy/22":
			body = `<main>Loading</main>`
		case "browser.test/vacancies":
			body = `{"details":[{"id":"22","description":"Write tests"}]}`
		default:
			t.Error("unexpected request")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body)), Header: http.Header{"Content-Type": {"text/html"}}}, nil
	})
	log := slog.Default()
	w := &catalog{}
	b := browserWorker{db: db, logger: log, writer: w, batch: 5, workers: 4, source: hh.NewHybrid("http://browser.test", "test", "", time.Second, time.Second, time.Hour, log)}
	plan := hh.Plan{ID: "test", Segments: []hh.Segment{{Tier: 0}}}
	if err := db.Set(ctx, "hh:manual", encoded(plan), 0).Err(); err != nil {
		t.Fatal(err)
	}
	if worked, err := b.scan(ctx, "hh:manual"); !worked || err != nil {
		t.Fatal(worked, err)
	}
	if db.ZCard(ctx, pending).Val() != 3 {
		t.Fatal("queued rows")
	}
	if worked, err := b.details(ctx); !worked || err != nil {
		t.Fatal(worked, err)
	}
	if len(w.rows) != 2 || w.rows[0].Description != "Go services" || w.rows[1].Description != "Write tests" || calls != 5 {
		t.Fatal(w.rows, calls)
	}
	if db.ZCard(ctx, pending).Val() != 0 || db.Exists(ctx, "hh:seen:11", "hh:seen:22").Val() != 2 {
		t.Fatal("queue acknowledgements")
	}
	if db.Get(ctx, "hh:saved").Val() != "2" || db.TTL(ctx, "hh:seen:33").Val() <= 0 || db.Exists(ctx, pauseKey).Val() != 0 {
		t.Fatal("restricted card must be skipped without pausing or counting it as saved")
	}
	if err := db.Set(ctx, "hh:paused", "1", 0).Err(); err != nil {
		t.Fatal(err)
	}
	if err := b.seed(ctx, time.Now(), config.Config{}); err != nil || db.Exists(ctx, "hh:paused").Val() != 1 {
		t.Fatal("seed cleared access pause", err)
	}
}
