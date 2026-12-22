package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"runtime"
	"slices"
	"sync"
	"time"

	"github.com/redis/go-redis/v9"
	"parser_service/config"
	"parser_service/internal/entity"
	hh "parser_service/internal/source/hhbrowser"
	"parser_service/internal/usecase"
)

const pending = "hh:pending"

type browserWorker struct {
	db             *redis.Client
	source         *hh.Source
	writer         usecase.VacancyWriter
	logger         *slog.Logger
	batch, workers int
	detailTurn     int
}

func runBrowser(ctx context.Context, c config.Config, w usecase.VacancyWriter, log *slog.Logger) error {
	db := redis.NewClient(&redis.Options{Addr: c.QueueAddr, Password: c.QueuePassword})
	defer db.Close()
	b := browserWorker{db: db, source: hh.New(c.HHBrowserURL, c.HHBrowserToken), writer: w, logger: log, batch: min(c.BatchSize, 5), workers: 1}
	hybrid := slices.Contains(c.Sources, "hh_hybrid")
	if hybrid {
		b.source = hybridSource(c, log)
	}
	if err := db.Ping(ctx).Err(); err != nil {
		return err
	}
	log.Info("public HH worker started", "mode", b.source.Name(), "interval", c.HHRequestDelay.String(), "hourly", c.Hourly, "batch", b.batch, "maxPending", c.HHMaxPending)
	// One worker per queue. Each step checkpoints before yielding to newer work.
	// Prioritize the hourly sweep while leaving slots for manual searches,
	// historical discovery and detail batches even during a large sweep.
	slots := []string{pending, "hh:fresh", pending, "hh:manual", pending, "hh:fresh", pending, "hh:history"}
	turn := 0
	var refresh time.Time
	for ctx.Err() == nil {
		// A deployment is not evidence that an earlier access issue has cleared.
		pause, err := db.Get(ctx, pauseKey).Result()
		if err == nil {
			if err = b.waitForAccess(ctx, c, pause); err != nil {
				return err
			}
			continue
		}
		if !errors.Is(err, redis.Nil) {
			return err
		}
		if !time.Now().Before(refresh) {
			limit := 4
			if !hybrid {
				limit, err = b.source.PublicSlots(ctx)
				if ctx.Err() != nil {
					return nil
				}
				if err != nil {
					log.Warn("HH capacity unavailable, using one worker", "error", err)
					limit = 1
				}
			}
			cpu := runtime.GOMAXPROCS(0)
			workers := detailWorkers(c.HHDetailWorkers, limit, cpu)
			if refresh.IsZero() || b.workers != workers {
				log.Info("HH detail capacity", "workers", workers, "mode", b.source.Name(), "cpu", cpu)
			}
			b.workers = workers
			refresh = time.Now().Add(time.Minute)
		}
		err = b.seed(ctx, time.Now().UTC(), c)
		worked := false
		var depth int64
		if err == nil {
			depth, err = db.ZCard(ctx, pending).Result()
		}
		if err == nil {
			for range slots {
				slot := slots[turn]
				turn = (turn + 1) % len(slots)
				if slot == pending {
					worked, err = b.details(ctx)
				} else if canScan(slot, depth, c.HHMaxPending) {
					worked, err = b.scan(ctx, slot)
				}
				if worked || err != nil {
					break
				}
			}
		}
		delay := 5 * time.Second
		if hybrid && worked && err == nil {
			continue
		}
		if err != nil && ctx.Err() == nil {
			log.Warn("HH import step failed", "error", err)
			if errors.Is(err, hh.ErrBlocked) {
				if err := db.SetNX(ctx, pauseKey, pauseValue(time.Now(), err), 0).Err(); err != nil {
					return fmt.Errorf("save HH access pause: %w", err)
				}
				continue
			}
			delay = time.Minute
		}
		select {
		case <-ctx.Done():
			return nil
		case <-time.After(delay):
		}
	}
	return nil
}

// A page contains up to 100 cards. Keep room for manual searches and
// stop historical discovery first. A deferred cursor stays in Redis.
func canScan(slot string, depth, limit int64) bool {
	switch slot {
	case "hh:history":
		limit /= 2
	case "hh:fresh":
		limit -= 100
	}
	return depth+100 <= limit
}

func encoded(v any) string { b, _ := json.Marshal(v); return string(b) }
func (b *browserWorker) seed(ctx context.Context, now time.Time, c config.Config) error {
	if err := b.db.Set(ctx, "hh:heartbeat", "1", 6*time.Minute).Err(); err != nil {
		return err
	}
	if !c.Hourly {
		return nil
	}
	if err := b.db.SetNX(ctx, "hh:history", encoded(hh.Plan{Query: c.Query, Area: c.HHArea}), 0).Err(); err != nil {
		return err
	}
	// Coalesce missed hours, preserving the oldest unprocessed watermark.
	hour := now.Truncate(time.Hour)
	last, err := b.db.Get(ctx, "hh:hour").Int64()
	if err != nil && !errors.Is(err, redis.Nil) {
		return err
	}
	if last >= hour.Unix() {
		return nil
	}
	since := hour.Add(-70 * time.Minute).Unix()
	if last > 0 {
		since = max(now.Add(-24*time.Hour).Unix(), min(since, last-600))
	}
	plan := hh.Plan{Query: c.Query, Area: c.HHArea, Fresh: true, Since: since}
	return b.db.Eval(ctx, `if redis.call("EXISTS",KEYS[2])==0 then
 redis.call("SET",KEYS[2],ARGV[2]); redis.call("SET",KEYS[1],ARGV[1]) end return 1`,
		[]string{"hh:hour", "hh:fresh"}, hour.Unix(), encoded(plan)).Err()
}

func (b *browserWorker) scan(ctx context.Context, key string) (bool, error) {
	raw, err := b.db.Get(ctx, key).Result()
	if err == redis.Nil || raw == "done" {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	var p hh.Plan
	if err = json.Unmarshal([]byte(raw), &p); err != nil {
		return false, err
	}
	if p.Segments == nil {
		src := b.source.Directory(hh.Segment{Query: p.Query, Area: p.Area, Fresh: true})
		if err = src.Fetch(ctx, nil); err != nil {
			return true, err
		}
		if err = p.Init(src.Result.Groups); err != nil {
			return true, err
		}

		return true, b.db.Set(ctx, key, encoded(p), 0).Err()
	}
	if key == "hh:manual" && p.Query != "" && !p.CheckedQuery && len(p.Segments) > 0 {
		// Try the exact worldwide/area query before expanding it by role.
		p.CheckedQuery = true
		p.Segments = append([]hh.Segment{{Query: p.Query, Area: p.Area, Tier: 2, Fresh: true}}, p.Segments...)
	}
	if len(p.Segments) == 0 {
		return false, errors.New("invalid cursor")
	}
	s := p.Segments[0]
	src := b.source.Page(s)
	if err = src.Fetch(ctx, nil); err != nil {
		return true, err
	}
	r := src.Result
	if key == "hh:manual" && p.Query != "" && len(s.Roles) == 0 && s.Page == 0 && r.Total <= r.Limit && s.Area == p.Area {
		p.Segments = p.Segments[:1]
	}
	if len(r.Cards) == 0 && r.Next {
		return true, errors.New("empty search page with continuation")
	}
	// Batch lookups and writes, acknowledge versions only after the gRPC commit.
	pipe := b.db.Pipeline()
	known := make([]*redis.StringCmd, len(r.Cards))
	queued := make([]*redis.StringCmd, len(r.Cards))
	for i, v := range r.Cards {
		known[i] = pipe.Get(ctx, "hh:seen:"+v.ID)
		queued[i] = pipe.HGet(ctx, "hh:cards", v.ID)
	}
	if _, err = pipe.Exec(ctx); err != nil && !errors.Is(err, redis.Nil) {
		return true, err
	}
	tx := b.db.TxPipeline()
	seen := map[string]bool{}
	for i, v := range r.Cards {
		if v.ID == "" || seen[v.ID] || v.Company == "" || v.Title == "" {
			continue
		}
		seen[v.ID] = true
		if s.Fresh && v.Published > 0 && v.Published < p.Since {
			continue
		}
		if value, e := known[i].Int64(); e == nil && value >= v.Changed {
			p.Skipped++
			continue
		}
		var old hh.Card
		if queued[i].Err() == nil && json.Unmarshal([]byte(queued[i].Val()), &old) == nil && old.Changed >= v.Changed {
			p.Skipped++
			continue
		}
		score := float64(band(p.Priority(v), v.Published))
		tx.HSet(ctx, "hh:cards", v.ID, encoded(v))
		tx.ZAdd(ctx, pending, redis.Z{Score: score, Member: v.ID})
		p.Queued++
	}
	p.Advance(r)
	finished := len(p.Segments) == 0
	if finished {
		if key == "hh:history" {
			tx.Set(ctx, key, "done", 24*time.Hour)
		} else {
			tx.Del(ctx, key)
		}
	} else {
		tx.Set(ctx, key, encoded(p), 0)
	}
	if key == "hh:manual" {
		status := "running"
		if finished {
			status = "completed"
		}
		tx.Set(ctx, "hh:status:"+p.ID, encoded(map[string]any{"status": status, "pages": p.Pages, "queued": p.Queued, "skippedVacancies": p.Skipped}), 7*24*time.Hour)
	}
	if _, err = tx.Exec(ctx); err != nil {
		return true, err
	}
	b.logger.Info("HH search page", "cycle", key, "tier", s.Tier, "page", s.Page, "cards", len(r.Cards), "queuedTotal", p.Queued, "overflow", p.Overflow, "finished", finished)
	return true, nil
}
func band(tier int, published int64) int64 { return int64(tier)*10000000000 - published }

func (b *browserWorker) details(ctx context.Context) (bool, error) {

	// Reserve occasional batches for lower tiers under permanent IT load.
	// Fall back to the highest available tier when the reserved tier is empty.
	tier := detailTier(b.detailTurn)
	capacity := b.batch * b.workers
	var ids []string
	var err error
	if tier > 0 {
		ids, err = b.db.ZRangeByScore(ctx, pending, &redis.ZRangeBy{
			Min: fmt.Sprint(band(tier-1, 0) + 1), Max: fmt.Sprint(band(tier, 0)), Count: int64(capacity),
		}).Result()
		if err != nil {
			return false, err
		}
	}
	if len(ids) == 0 {
		ids, err = b.db.ZRange(ctx, pending, 0, int64(capacity-1)).Result()
	}
	if err != nil || len(ids) == 0 {
		return false, err
	}
	raw, err := b.db.HMGet(ctx, "hh:cards", ids...).Result()
	if err != nil {
		return false, err
	}
	cards := make([]hh.Card, len(ids))
	for i, v := range raw {
		str, ok := v.(string)
		if !ok || json.Unmarshal([]byte(str), &cards[i]) != nil || cards[i].ID != ids[i] {
			return false, fmt.Errorf("bad queue entry %s", ids[i])
		}
	}
	// Only the coordinator reads the queue. Wait before the next scan,
	// so updates cannot race a commit of an older version of the same ID.
	var wg sync.WaitGroup
	failures := make([]error, b.workers)
	for i := 0; i < len(cards); i += b.batch {
		part := cards[i:min(i+b.batch, len(cards))]
		wg.Go(func() { failures[i/b.batch] = b.commitDetails(ctx, part) })
	}
	wg.Wait()
	b.detailTurn++
	return true, errors.Join(failures...)
}

func (b *browserWorker) commitDetails(ctx context.Context, cards []hh.Card) error {
	saved := map[string]bool{}
	batch := b.source.Batch(cards)
	err := batch.Fetch(ctx, func(rows []entity.Vacancy) error {
		if err := b.writer.WriteBatch(ctx, rows); err != nil {
			return err
		}
		for _, v := range rows {
			saved[v.Link] = true
		}
		return nil
	})
	if err != nil {
		return err
	}
	tx := b.db.TxPipeline()
	for i, v := range cards {
		if saved["https://hh.ru/vacancy/"+v.ID] {
			tx.Set(ctx, "hh:seen:"+v.ID, v.Changed, 30*24*time.Hour)
		} else if batch.Result.Details[i].Restricted {
			// Skip this version across overlapping searches. A changed card is eligible immediately.
			tx.Set(ctx, "hh:seen:"+v.ID, v.Changed, 24*time.Hour)
		}
		tx.ZRem(ctx, pending, v.ID)
		tx.HDel(ctx, "hh:cards", v.ID)
	}
	tx.IncrBy(ctx, "hh:saved", int64(len(saved)))
	if _, err = tx.Exec(ctx); err != nil {
		return err
	}
	b.logger.Info("HH batch committed", "saved", len(saved), "skipped", len(cards)-len(saved))
	return nil
}

// The configured number is an optional ceiling, never a request to
// oversubscribe either service. Go 1.25 respects container CPU limits.
func detailWorkers(configured, slots, cpu int) int {
	count := min(8, slots, cpu)
	if configured > 0 {
		count = min(count, configured)
	}
	return max(1, count)
}

func detailTier(turn int) int {
	switch turn % 10 {
	case 4, 8:
		return 1
	case 9:
		return 2
	}
	return 0
}
