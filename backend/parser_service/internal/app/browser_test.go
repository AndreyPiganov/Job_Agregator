package app

import (
	"context"
	"encoding/json"
	"os"
	"testing"
	"time"

	"github.com/redis/go-redis/v9"
	"parser_service/config"
	hh "parser_service/internal/source/hhbrowser"
)

func TestDetailPriority(t *testing.T) {
	var count [3]int
	for i := range 10 {
		count[detailTier(i)]++
	}
	if count != [3]int{7, 2, 1} {
		t.Fatalf("priority distribution %v", count)
	}
	if band(0, 100) >= band(1, 200) || band(1, 200) >= band(2, 300) || band(0, 200) >= band(0, 100) {
		t.Fatal("incorrect ranking")
	}
}

// Use only an isolated, disposable Redis instance supplied by the test runner.
func TestBrowserHourly(t *testing.T) {
	addr := os.Getenv("TEST_DISPOSABLE_REDIS")
	if addr == "" {
		t.Skip("requires disposable Redis")
	}
	db := redis.NewClient(&redis.Options{Addr: addr})
	defer db.Close()
	ctx := context.Background()
	if n, err := db.DBSize(ctx).Result(); err != nil || n != 0 {
		t.Fatal("expected empty test instance", err)
	}
	worker := browserWorker{db: db}
	start := time.Date(2026, 1, 1, 11, 0, 0, 0, time.UTC)
	seed := func(offset time.Duration) {
		t.Helper()
		if err := worker.seed(ctx, start.Add(offset), config.Config{Hourly: true}); err != nil {
			t.Fatal(err)
		}
	}
	seed(0)
	initial, err := db.Get(ctx, "hh:fresh").Result()
	if err != nil {
		t.Fatal(err)
	}
	seed(time.Hour)
	if db.Get(ctx, "hh:fresh").Val() != initial {
		t.Fatal("overlapping hourly run")
	}
	if err = db.Del(ctx, "hh:fresh").Err(); err != nil {
		t.Fatal(err)
	}
	seed(time.Hour + time.Minute)
	var p hh.Plan
	if err = json.Unmarshal([]byte(db.Get(ctx, "hh:fresh").Val()), &p); err != nil || !p.Fresh || p.Since != start.Add(-10*time.Minute).Unix() {
		t.Fatalf("missing overlap: %+v %v", p, err)
	}
	if err = db.Del(ctx, "hh:fresh").Err(); err != nil {
		t.Fatal(err)
	}
	seed(90 * time.Minute)
	if db.Exists(ctx, "hh:fresh").Val() != 0 {
		t.Fatal("duplicate sweep in one hour")
	}
}
