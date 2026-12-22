package app

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"time"

	"parser_service/config"
	hh "parser_service/internal/source/hhbrowser"
	"parser_service/internal/source/hhhtml"
)

const pauseKey = "hh:paused"
const manualPause = "1"

type accessReview struct {
	Reason string
	Path   string
	Next   time.Time
	Checks int
}

func hybridSource(c config.Config, log *slog.Logger) *hh.Source {
	return hh.NewHybrid(c.HHBrowserURL, c.HHBrowserToken, c.HTTPUserAgent, c.HTTPTimeout, c.HHRequestDelay, c.HHHTMLCooldown, log)
}

// A 403 review runs daily, independently of the shorter transient-error cooldown.
func nextAccessCheck(now, notBefore time.Time) time.Time {
	next := now.Add(24 * time.Hour)
	if notBefore.After(next) {
		return notBefore.UTC()
	}
	return next.UTC()
}

func pauseValue(now time.Time, err error) string {
	// With concurrent batches the bare sentinel comes from workers waiting
	// for a permit. An actual challenge wins over a simultaneous plain 403.
	if joined, ok := err.(interface{ Unwrap() []error }); ok {
		for _, cause := range joined.Unwrap() {
			var plain *hhhtml.Forbidden
			if cause != hhhtml.ErrBlocked && errors.Is(cause, hhhtml.ErrBlocked) && !errors.As(cause, &plain) {
				return manualPause
			}
		}
	}
	var denied *hhhtml.Forbidden
	if !errors.As(err, &denied) {
		return manualPause
	}
	return encoded(accessReview{Reason: "http_403", Path: denied.Path, Next: nextAccessCheck(now, denied.NotBefore)})
}

func (r accessReview) afterFailure(now, retryAt time.Time, err error) string {
	var denied *hhhtml.Forbidden
	if !errors.As(err, &denied) && !errors.Is(err, hhhtml.ErrCooling) {
		// A CAPTCHA, login, unknown page or missing vacancy needs manual review.
		return manualPause
	}
	r.Checks++
	if denied != nil && denied.NotBefore.After(retryAt) {
		retryAt = denied.NotBefore
	}
	r.Next = nextAccessCheck(now, retryAt)
	return encoded(r)
}

// A stale check must never overwrite a new manual pause or another review.
func (b *browserWorker) changePause(ctx context.Context, expected, next string) (bool, error) {
	n, err := b.db.Eval(ctx, `if redis.call("GET", KEYS[1]) ~= ARGV[1] then return 0 end
 if ARGV[2] == "" then redis.call("DEL", KEYS[1]) else redis.call("SET", KEYS[1], ARGV[2]) end
 return 1`, []string{pauseKey}, expected, next).Int()
	return n == 1, err
}

func (b *browserWorker) waitForAccess(ctx context.Context, c config.Config, raw string) error {
	for ctx.Err() == nil {
		var r accessReview
		if b.source.Name() != "hh_hybrid" || json.Unmarshal([]byte(raw), &r) != nil || r.Reason != "http_403" || r.Path == "" || r.Next.IsZero() || r.Checks < 0 {
			b.logger.Warn("HH remains suspended pending manual access review", "mode", b.source.Name())
			<-ctx.Done()
			return nil
		}
		b.logger.Warn("HH access check scheduled", "reason", r.Reason, "nextCheck", r.Next, "check", r.Checks+1)
		select {
		case <-ctx.Done():
			return nil
		case <-time.After(time.Until(r.Next)):
		}
		// Reserve the next interval before sending a request. A crash or restart
		// during the check must not immediately repeat it.
		reserved := r.afterFailure(time.Now(), time.Time{}, hhhtml.ErrCooling)
		claimed, err := b.changePause(ctx, raw, reserved)
		if err != nil || !claimed {
			return err
		}
		candidate := hybridSource(c, b.logger)
		retryAt, checkErr := candidate.CheckAccess(ctx, r.Path, hh.Segment{Query: c.Query, Area: c.HHArea, Fresh: true})
		if ctx.Err() != nil {
			return nil
		}
		next := ""
		if checkErr != nil {
			b.logger.Warn("HH access check failed", "check", r.Checks+1, "error", checkErr)
			next = r.afterFailure(time.Now(), retryAt, checkErr)
		}
		changed, err := b.changePause(ctx, reserved, next)
		if err != nil || !changed {
			return err
		}
		if next == "" {
			// Reuse the probe's request budget, including the last 5s interval.
			b.source = candidate
			b.logger.Info("HH public access verified, resuming queue", "check", r.Checks+1, "interval", c.HHRequestDelay.String())
			return nil
		}
		raw = next
	}
	return nil
}
