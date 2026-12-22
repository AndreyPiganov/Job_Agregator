package habr

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"parser_service/internal/entity"
)

func TestWorkerCount(t *testing.T) {
	for _, c := range []struct{ cpu, limit, want int }{{1, 0, 1}, {2, 0, 2}, {16, 0, 4}, {16, 2, 2}, {2, 4, 2}} {
		if got := workerCount(c.cpu, c.limit); got != c.want {
			t.Errorf("%+v got %d", c, got)
		}
	}
}

func cardsHTML(count int) string {
	var b strings.Builder
	for i := 1; i <= count; i++ {
		b.WriteString(strings.Replace(cardHTML, "/vacancies/1", fmt.Sprintf("/vacancies/%d", i), 1))
	}
	return b.String()
}

func TestGlobalStartIntervalAndOverlap(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var mu sync.Mutex
		var starts []time.Time
		active, peak := 0, 0
		s := fixture(t, func(req *http.Request) (int, string) {
			mu.Lock()
			starts = append(starts, time.Now())
			if req.URL.Path == "/vacancies" {
				mu.Unlock()
				return 200, cardsHTML(7) + cardHTML
			}
			active++
			peak = max(peak, active)
			mu.Unlock()
			time.Sleep(2500 * time.Millisecond)
			mu.Lock()
			active--
			mu.Unlock()
			return 200, job
		})
		s.delay = time.Second
		s.client.Timeout = 5 * time.Second
		s.maxWorkers = 2
		var batches []int
		err := s.Fetch(t.Context(), func(rows []entity.Vacancy) error { batches = append(batches, len(rows)); return nil })
		if err != nil {
			t.Fatal(err)
		}
		if len(starts) != 8 || peak != min(2, runtime.GOMAXPROCS(0)) || fmt.Sprint(batches) != "[5 2]" || len(s.seen) != 7 {
			t.Fatalf("requests=%d peak=%d batches=%v seen=%d", len(starts), peak, batches, len(s.seen))
		}
		for i := 1; i < len(starts); i++ {
			if starts[i].Sub(starts[i-1]) < time.Second {
				t.Fatal("burst", starts)
			}
		}
	})
}

func TestRetryAfterStopsEntirePage(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		s := New("test", "", time.Second, time.Millisecond, 0, slog.Default())
		var calls atomic.Int32
		s.client.Transport = roundTrip(func(req *http.Request) (*http.Response, error) {
			calls.Add(1)
			status, body := 200, cardsHTML(10)
			if req.URL.Path != "/vacancies" {
				status, body = 429, ""
			}
			return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(body)), Header: http.Header{"Content-Type": {"text/html"}, "Retry-After": {"120"}}}, nil
		})
		if err := s.Fetch(t.Context(), nil); err == nil || !strings.Contains(err.Error(), "429") {
			t.Fatal(err)
		}
		if calls.Load() != 2 || time.Until(s.nextRequest) != 2*time.Minute {
			t.Fatal("retry not shared", calls.Load(), s.nextRequest)
		}
		ctx, cancel := context.WithTimeout(t.Context(), time.Second)
		defer cancel()
		if err := s.Fetch(ctx, nil); !errors.Is(err, context.DeadlineExceeded) || calls.Load() != 2 {
			t.Fatal(err, calls.Load())
		}
	})
}

func TestWriteFailureCancelsWorkers(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		s := fixture(t, func(req *http.Request) (int, string) {
			if req.URL.Path == "/vacancies" {
				return 200, cardsHTML(20)
			}
			return 200, job
		})
		s.delay = time.Second
		fail := errors.New("write failed")
		writes := 0
		err := s.Fetch(t.Context(), func([]entity.Vacancy) error {
			writes++
			if writes == 2 {
				return fail
			}
			return nil
		})
		if !errors.Is(err, fail) || writes != 2 || len(s.seen) != 5 {
			t.Fatal(err, writes, len(s.seen))
		}
	})
}
