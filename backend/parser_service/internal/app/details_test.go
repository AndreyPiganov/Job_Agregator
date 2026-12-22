package app

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/redis/go-redis/v9"
	"parser_service/internal/entity"
	hh "parser_service/internal/source/hhbrowser"
)

func TestScanBudget(t *testing.T) {
	for _, test := range []struct {
		slot string
		last int64
	}{{"hh:manual", 2900}, {"hh:fresh", 2800}, {"hh:history", 1400}} {
		if !canScan(test.slot, test.last, 3000) || canScan(test.slot, test.last+1, 3000) {
			t.Error(test.slot)
		}
	}
}

type rejectingWriter struct{}

func (rejectingWriter) WriteBatch(_ context.Context, rows []entity.Vacancy) error {
	if strings.HasSuffix(rows[0].Link, "/3") {
		return errors.New("db unavailable")
	}
	return nil
}

func TestIndependentDetailBatches(t *testing.T) {
	addr := os.Getenv("TEST_DISPOSABLE_REDIS")
	if addr == "" {
		t.Skip("requires disposable Redis")
	}
	db := redis.NewClient(&redis.Options{Addr: addr})
	defer db.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	if n, err := db.Exists(ctx, pending, "hh:cards", "hh:saved").Result(); err != nil || n != 0 {
		t.Fatal("expected unused queue", err)
	}
	for _, id := range []string{"1", "2", "3", "4", "5"} {
		v := hh.Card{ID: id, Title: "QA", Company: "test", Changed: 42}
		if err := db.HSet(ctx, "hh:cards", id, encoded(v)).Err(); err != nil {
			t.Fatal(err)
		}
		if err := db.ZAdd(ctx, pending, redis.Z{Member: id}).Err(); err != nil {
			t.Fatal(err)
		}
	}
	var arrived atomic.Int32
	both := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct{ IDs []string }
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			t.Error(err)
			return
		}
		if arrived.Add(1) == 2 {
			close(both)
		}
		select {
		case <-both:
		case <-ctx.Done():
			t.Error("requests ran sequentially")
			return
		}
		var details []map[string]string
		for _, id := range req.IDs {
			details = append(details, map[string]string{"id": id, "description": "engineering"})
		}
		json.NewEncoder(w).Encode(map[string]any{"details": details})
	}))
	defer server.Close()
	b := browserWorker{db: db, writer: rejectingWriter{}, source: hh.New(server.URL, "test"), logger: slog.Default(), batch: 2, workers: 2}
	if worked, err := b.details(ctx); !worked || err == nil || arrived.Load() != 2 {
		t.Fatalf("expected one failure and two concurrent requests: %v %v %d", worked, err, arrived.Load())
	}
	if ids := db.ZRange(ctx, pending, 0, -1).Val(); strings.Join(ids, ",") != "3,4,5" {
		t.Errorf("remaining IDs %v", ids)
	}
	if db.Get(ctx, "hh:saved").Val() != "2" || db.HLen(ctx, "hh:cards").Val() != 3 || db.Exists(ctx, "hh:seen:3").Val() != 0 || db.Get(ctx, "hh:seen:1").Val() != "42" {
		t.Fatal("inconsistent acknowledgements")
	}
}

func TestDetailWorkers(t *testing.T) {
	for _, c := range []struct{ configured, slots, cpu, want int }{
		{0, 4, 16, 4}, {0, 8, 2, 2}, {2, 4, 16, 2}, {8, 3, 16, 3}, {0, 100, 100, 8}, {0, 0, 1, 1},
	} {
		if got := detailWorkers(c.configured, c.slots, c.cpu); got != c.want {
			t.Errorf("%+v got %d", c, got)
		}
	}
}
