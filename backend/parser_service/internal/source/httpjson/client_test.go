package httpjson

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestAuthAndNoCrossHostRedirect(t *testing.T) {
	targetCalled := false
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { targetCalled = true }))
	defer target.Close()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer private-token" || r.UserAgent() != "parser-test" {
			t.Error("headers missing")
		}
		http.Redirect(w, r, target.URL, http.StatusFound)
	}))
	defer server.Close()
	err := New(time.Second, 0, "parser-test", "private-token").Get(context.Background(), server.URL, &map[string]any{})
	var status *StatusError
	if !errors.As(err, &status) || status.Code != 302 || targetCalled {
		t.Fatalf("redirect policy failed: %v", err)
	}
}

func TestStatusAndBodyLimits(t *testing.T) {
	for _, code := range []int{401, 403, 429} {
		t.Run(fmt.Sprint(code), func(t *testing.T) {
			calls := 0
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls++
				w.Header().Set("Retry-After", "60")
				w.WriteHeader(code)
				_, _ = w.Write([]byte("sensitive-response"))
			}))
			defer server.Close()
			err := New(time.Second, 0, "test", "").Get(context.Background(), server.URL, &map[string]any{})
			if err == nil || calls != 1 || strings.Contains(err.Error(), "sensitive-response") {
				t.Fatalf("calls=%d, err=%v", calls, err)
			}
		})
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(strings.Repeat(" ", maxBodySize+1)))
	}))
	defer server.Close()
	if err := New(time.Second, 0, "test", "").Get(context.Background(), server.URL, &map[string]any{}); err == nil {
		t.Fatal("accepted oversized body")
	}
}

func TestRetryAndCancellation(t *testing.T) {
	calls := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if calls == 1 {
			w.WriteHeader(503)
			return
		}
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer server.Close()
	client := New(time.Second, 0, "test", "")
	var result struct{ OK bool }
	if err := client.Get(context.Background(), server.URL, &result); err != nil || !result.OK || calls != 2 {
		t.Fatalf("retry failed: %v, %+v, calls=%d", err, result, calls)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := client.Get(ctx, server.URL, &result); !errors.Is(err, context.Canceled) || calls != 2 {
		t.Fatalf("cancel ignored: %v", err)
	}
}
