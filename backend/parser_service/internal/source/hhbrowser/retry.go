package hhbrowser

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"time"

	"parser_service/internal/source/publichttp"
)

type browserFailure struct {
	Reason     string
	Status     int
	RetryAfter string
	HTTP       int
}

func (e browserFailure) Error() string {
	return fmt.Sprintf("Playwright %s (service HTTP %d, upstream status %d)", e.Reason, e.HTTP, e.Status)
}

func (s *Source) fetchBrowser(ctx context.Context) error {
	for attempt := 1; ; attempt++ {
		if s.direct != nil {
			if err := s.direct.web.Wait(ctx); err != nil {
				return err
			}
		}
		err := s.browserOnce(ctx)
		if err == nil || ctx.Err() != nil {
			return err
		}
		var failure *browserFailure
		if !errors.As(err, &failure) {
			return err
		}
		entry := slog.With("source", "hh", "transport", "playwright", "reason", failure.Reason, "status", failure.Status, "serviceStatus", failure.HTTP, "attempt", attempt, "maxAttempts", publichttp.Attempts)
		switch failure.Reason {
		case "captcha", "page_unavailable", "access_denied", "login_redirect", "unexpected_redirect":
			entry.Warn("HH public access suspended")
			if s.direct != nil {
				s.direct.web.Stop()
			}
			return fmt.Errorf("%w: %w", ErrBlocked, err)
		}
		if failure.Status == 429 || failure.HTTP == 429 || failure.Reason == "rate_limited" || failure.RetryAfter != "" {
			entry.Warn("HH browser cooldown")
			if s.direct != nil {
				return s.direct.web.Cooldown(failure.RetryAfter, err.Error())
			}
			return fmt.Errorf("%w: %w", ErrBlocked, err)
		}
		transient := failure.HTTP == http.StatusServiceUnavailable || failure.Reason == "timeout" || failure.Reason == "network_error" || failure.Status >= 500 || failure.Status == 408
		if !transient || attempt >= publichttp.Attempts {
			entry.Warn("HH browser request stopped")
			if failure.Status >= 500 && s.direct != nil {
				return s.direct.web.Cooldown("", err.Error())
			}
			return err
		}
		backoff := time.Second << attempt
		entry.Warn("retrying browser request", "retryIn", backoff.String())
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(backoff):
		}
	}
}
