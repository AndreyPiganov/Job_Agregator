package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/redis/go-redis/v9"
	"parser_service/config"
	"parser_service/internal/entity"
	hh "parser_service/internal/source/hhbrowser"
	"parser_service/internal/usecase"
)

const pending = "hh:pending"

type browserWorker struct {
	db     *redis.Client
	source *hh.Source
	writer usecase.VacancyWriter
	logger *slog.Logger
	batch  int
}

func runBrowser(ctx context.Context, c config.Config, w usecase.VacancyWriter, log *slog.Logger) error {
	db := redis.NewClient(&redis.Options{Addr: c.QueueAddr, Password: c.QueuePassword})
	defer db.Close()
	b := browserWorker{db, hh.New(c.HHBrowserURL, c.HHBrowserToken), w, log, min(c.BatchSize, 5)}
	if err := db.Ping(ctx).Err(); err != nil {
		return err
	}
	log.Info("public HH worker started", "hourly", c.Hourly, "batch", b.batch)
	// One worker per queue. Each step checkpoints before yielding to newer work.
	turn := 0
	for ctx.Err() == nil {
		now := time.Now().UTC()
		err := b.seed(ctx, now, c)
		worked := false
		if err == nil {
			for i := 0; i < 4; i++ {
				slot := turn % 4
				turn++
				switch slot {
				case 0:
					worked, err = b.scan(ctx, "hh:fresh")
				case 1:
					worked, err = b.details(ctx)
				case 2:
					worked, err = b.scan(ctx, "hh:history")
				case 3:
					worked, err = b.scan(ctx, "hh:manual")
				}
				if worked || err != nil {
					break
				}
			}
		}
		delay := 5 * time.Second
		if err != nil && ctx.Err() == nil {
			log.Warn("HH import step failed", "error", err)
			if errors.Is(err, hh.ErrBlocked) {
				log.Warn("HH access suspended until manual review and restart")
				_ = db.Set(ctx, "hh:paused", "1", 0).Err()
				<-ctx.Done()
				return nil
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
func encoded(v any) string { b, _ := json.Marshal(v); return string(b) }
func (b *browserWorker) seed(ctx context.Context, now time.Time, c config.Config) error {
	if err := b.db.Set(ctx, "hh:heartbeat", "1", 6*time.Minute).Err(); err != nil {
		return err
	}
	if err := b.db.Del(ctx, "hh:paused").Err(); err != nil {
		return err
	}
	if !c.Hourly {
		return nil
	}
	if err := b.db.SetNX(ctx, "hh:history", encoded(hh.Plan{Query: c.Query, Area: c.HHArea}), 0).Err(); err != nil {
		return err
	}
	hour := now.Truncate(time.Hour)
	return b.db.Eval(ctx, `if redis.call("GET",KEYS[1])~=ARGV[1] and redis.call("EXISTS",KEYS[2])==0 then
 redis.call("SET",KEYS[2],ARGV[2]); redis.call("SET",KEYS[1],ARGV[1]) end return 1`,
		[]string{"hh:hour", "hh:fresh"}, hour.Unix(), encoded(hh.Plan{Query: c.Query, Area: c.HHArea, Fresh: true, Since: hour.Add(-70 * time.Minute).Unix()})).Err()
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
		src := b.source.Page(hh.Segment{Area: p.Area, Fresh: true})
		if err = src.Fetch(ctx, nil); err != nil {
			return true, err
		}
		if err = p.Init(src.Result.Groups); err != nil {
			return true, err
		}
		return true, b.db.Set(ctx, key, encoded(p), 0).Err()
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
		tx.Set(ctx, "hh:status:"+p.ID, encoded(map[string]any{"status": status, "pages": p.Pages, "queued": p.Queued, "skippedVacancies": p.Skipped}), 24*time.Hour)
	}
	if _, err = tx.Exec(ctx); err != nil {
		return true, err
	}
	b.logger.Info("HH search page", "cycle", key, "tier", s.Tier, "page", s.Page, "cards", len(r.Cards), "queuedTotal", p.Queued, "overflow", p.Overflow, "finished", finished)
	return true, nil
}
func band(tier int, published int64) int64 { return int64(tier)*10000000000 - published }

func (b *browserWorker) details(ctx context.Context) (bool, error) {
	ids, err := b.db.ZRange(ctx, pending, 0, int64(b.batch-1)).Result()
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
	saved := map[string]bool{}
	err = b.source.Batch(cards).Fetch(ctx, func(rows []entity.Vacancy) error {
		if err := b.writer.WriteBatch(ctx, rows); err != nil {
			return err
		}
		for _, v := range rows {
			saved[v.Link] = true
		}
		return nil
	})
	if err != nil {
		return true, err
	}
	tx := b.db.TxPipeline()
	for _, v := range cards {
		if saved["https://hh.ru/vacancy/"+v.ID] {
			tx.Set(ctx, "hh:seen:"+v.ID, v.Changed, 30*24*time.Hour)
		}
		tx.ZRem(ctx, pending, v.ID)
		tx.HDel(ctx, "hh:cards", v.ID)
	}
	if _, err = tx.Exec(ctx); err != nil {
		return true, err
	}
	b.logger.Info("HH batch committed", "saved", len(saved), "skipped", len(cards)-len(saved))
	return true, nil
}
