package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/redis/go-redis/v9"
	"io"
	"log/slog"
	"net/http"
	"os"
	"parser_service/config"
	"parser_service/internal/source/hhhtml"
	"strings"
	"testing"
	"time"
)

func TestAccessSchedule(t *testing.T) {
	now := time.Now().UTC()
	denied := &hhhtml.Forbidden{Path: "/vacancy/42", NotBefore: now.Add(time.Hour)}
	if pauseValue(now, errors.Join(denied, fmt.Errorf("%w: captcha", hhhtml.ErrBlocked))) != manualPause {
		t.Fatal("concurrent CAPTCHA requires review")
	}
	var review accessReview
	if json.Unmarshal([]byte(pauseValue(now, errors.Join(hhhtml.ErrBlocked, denied))), &review) != nil || !review.Next.Equal(now.Add(24*time.Hour)) || review.Path != denied.Path {
		t.Fatal(review)
	}
	for attempt := 1; attempt <= 4; attempt++ {
		now = review.Next
		raw := review.afterFailure(now, time.Time{}, denied)
		if json.Unmarshal([]byte(raw), &review) != nil || !review.Next.Equal(now.Add(24*time.Hour)) || review.Checks != attempt {
			t.Fatal(raw)
		}
	}
	retry := now.Add(50 * time.Hour)
	denied.NotBefore = retry
	if json.Unmarshal([]byte(pauseValue(now, denied)), &review) != nil || !review.Next.Equal(retry) {
		t.Fatal("first check shortened Retry-After")
	}
	raw := review.afterFailure(now, retry, hhhtml.ErrCooling)
	if json.Unmarshal([]byte(raw), &review) != nil || !review.Next.Equal(retry) {
		t.Fatal(raw)
	}
	for _, err := range []error{hhhtml.ErrBlocked, hhhtml.ErrMarkup, hhhtml.ErrMissing} {
		if pauseValue(now, err) != manualPause || review.afterFailure(now, time.Time{}, err) != manualPause {
			t.Fatalf("expected manual stop for %v", err)
		}
	}
}

func TestAccessRecoveryRedis(t *testing.T) {
	addr := os.Getenv("TEST_DISPOSABLE_REDIS")
	if addr == "" {
		t.Skip("requires disposable Redis")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	db := redis.NewClient(&redis.Options{Addr: addr, DB: 3})
	defer db.Close()
	if n, err := db.DBSize(ctx).Result(); err != nil || n != 0 {
		t.Fatal("expected unused DB", err)
	}
	cfg := config.Config{HTTPTimeout: time.Second, HHRequestDelay: time.Second, HHHTMLCooldown: time.Hour}
	b := browserWorker{db: db, logger: slog.Default(), source: hybridSource(cfg, slog.Default())}
	old := http.DefaultTransport
	defer func() { http.DefaultTransport = old }()
	var calls []string
	http.DefaultTransport = offlineTransport(func(req *http.Request) (*http.Response, error) {
		calls = append(calls, req.URL.Path)
		body := "<div data-qa=\"vacancy-description\">QA</div>"
		if req.URL.Path == "/search/vacancy" {
			body = `<template id="HH-Lux-InitialState">{"vacancySearchResult":{"totalResults":0,"vacancies":[]}}</template>`
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body)), Header: http.Header{"Content-Type": {"text/html"}}}, nil
	})
	if err := db.ZAdd(ctx, pending, redis.Z{Member: "42"}).Err(); err != nil {
		t.Fatal(err)
	}
	due := pauseValue(time.Now().Add(-25*time.Hour), &hhhtml.Forbidden{Path: "/vacancy/42", NotBefore: time.Now().Add(-time.Minute)})
	if err := db.Set(ctx, pauseKey, manualPause, 0).Err(); err != nil {
		t.Fatal(err)
	}
	if err := b.waitForAccess(ctx, cfg, due); err != nil || len(calls) != 0 || db.Get(ctx, pauseKey).Val() != manualPause {
		t.Fatal("stale check", err)
	}
	if err := db.Set(ctx, pauseKey, due, 0).Err(); err != nil {
		t.Fatal(err)
	}
	if err := b.waitForAccess(ctx, cfg, due); err != nil {
		t.Fatal(err)
	}
	if strings.Join(calls, ",") != "/vacancy/42,/search/vacancy" || db.Exists(ctx, pauseKey).Val() != 0 || db.ZCard(ctx, pending).Val() != 1 {
		t.Fatal("failed to resume intact queue", calls)
	}
}
