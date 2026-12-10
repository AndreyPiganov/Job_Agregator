package hhhtml

import (
	"context"
	"io"
	"log/slog"
	"os"
	"testing"
	"time"

	"parser_service/internal/entity"
)

// Opt-in authorized check: one search page, at most one detail, no DB or gRPC.
func TestLiveHTML(t *testing.T) {
	if os.Getenv("HH_HTML_LIVE_TEST") != "1" {
		t.Skip("set HH_HTML_LIVE_TEST=1 only with permission to collect HH HTML")
	}
	ua := os.Getenv("PARSER_HTTP_USER_AGENT")
	if ua == "" {
		t.Fatal("PARSER_HTTP_USER_AGENT is required")
	}
	s := New(Options{UserAgent: ua, Query: "Golang", MaxPages: 1, MaxVacancies: 1, Timeout: 20 * time.Second, Delay: 5 * time.Second, Cooldown: time.Hour}, slog.New(slog.NewTextHandler(io.Discard, nil)))
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Second)
	defer cancel()
	count := 0
	start := time.Now()
	err := s.Fetch(ctx, func(batch []entity.Vacancy) error { count += len(batch); return nil })
	t.Logf("normalized=%d elapsed=%s database_writes=0", count, time.Since(start).Round(time.Millisecond))
	if err != nil {
		t.Fatal(err)
	}
	if count != 1 {
		t.Fatal("no compatible vacancy received")
	}
}
