package publichttp

import (
	"bytes"
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"testing"
	"testing/synctest"
	"time"
)

type transport func(*http.Request) (*http.Response, error)

func (f transport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestRetryAndLogs(t *testing.T) {
	for _, test := range []struct {
		name     string
		status   int
		body     string
		attempts int
		reason   string
	}{
		{"success after 503", 503, "busy", 3, "http_503"},
		{"timeout", 0, "", 3, "timeout"},
		{"captcha", 403, "<form action='/captcha'></form>", 1, "captcha"},
		{"challenge on 503", 503, "<title>Captcha</title>", 1, "captcha"},
		{"restricted", 403, "", 1, "access_denied"},
		{"rate", 429, "", 1, "rate_limited"},
	} {
		t.Run(test.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				var logs bytes.Buffer
				old := slog.Default()
				slog.SetDefault(slog.New(slog.NewJSONHandler(&logs, nil)))
				defer slog.SetDefault(old)
				calls, permits := 0, 0
				start := time.Now()
				client := &http.Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
					calls++
					status := test.status
					if status == 0 {
						return nil, context.DeadlineExceeded
					}
					if calls == 3 {
						status = 200
					}
					return &http.Response{StatusCode: status, Header: http.Header{"Content-Type": {"text/html"}}, Body: io.NopCloser(strings.NewReader(test.body + " secret-body"))}, nil
				})}
				req, _ := http.NewRequestWithContext(t.Context(), "GET", "https://example.test/search/vacancy?text=secret-query&page=1", nil)
				page, err := Read(client, req, "hh", 4096, func(context.Context) error { permits++; return nil })
				if test.status == 0 {
					if err == nil || !strings.Contains(err.Error(), "timeout") {
						t.Fatal(err)
					}
				} else if err != nil || page.Response == nil {
					t.Fatal(err)
				}
				if test.reason == "captcha" && page.Block != "captcha" {
					t.Fatal("missing CAPTCHA signal")
				}
				if calls != test.attempts || calls != permits {
					t.Fatal(calls, permits)
				}
				if calls == 3 && time.Since(start) != 6*time.Second {
					t.Fatal(time.Since(start))
				}
				if !strings.Contains(logs.String(), test.reason) || strings.Contains(logs.String(), "secret") || !strings.Contains(logs.String(), `"attempt":1`) {
					t.Fatal(logs.String())
				}
			})
		})
	}
}

func TestCancelBackoff(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	req, _ := http.NewRequestWithContext(ctx, "GET", "https://example.test/1", nil)
	client := &http.Client{Transport: transport(func(*http.Request) (*http.Response, error) { cancel(); return nil, errors.New("error") })}
	_, err := Read(client, req, "habr", 1024, func(context.Context) error { return nil })
	if !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
}
