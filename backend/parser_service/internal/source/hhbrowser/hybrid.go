package hhbrowser

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"time"

	"parser_service/internal/source/hhhtml"
)

type hybrid struct {
	web     *hhhtml.PublicClient
	browser chan struct{}
	logger  *slog.Logger
}

func NewHybrid(url, token, agent string, timeout, delay, cooldown time.Duration, logger *slog.Logger) *Source {
	src := New(url, token)
	src.direct = &hybrid{web: hhhtml.NewPublicClient(hhhtml.Options{UserAgent: agent, Timeout: timeout, Delay: delay, Cooldown: cooldown}, nil), browser: make(chan struct{}, 1), logger: logger}
	return src
}

// CheckAccess runs on a fresh hybrid client while the queue is paused.
// Require usable HTML on the failed route. Never fall back to the browser.
func (s *Source) CheckAccess(ctx context.Context, path string, search Segment) (time.Time, error) {
	if s.direct == nil {
		return time.Time{}, ErrBlocked
	}
	web := s.direct.web
	if id, detail := strings.CutPrefix(path, "/vacancy/"); detail {
		if !numericID.MatchString(id) {
			return time.Time{}, ErrBlocked
		}
		doc, err := web.Get(ctx, path)
		if err != nil {
			return web.RetryAt(), err
		}
		if _, err = hhhtml.Description(doc, id); err != nil {
			return time.Time{}, err
		}
		path = searchPath(search)
	} else if !strings.HasPrefix(path, "/search/vacancy?") {
		return time.Time{}, ErrBlocked
	}
	doc, err := web.Get(ctx, path)
	if err != nil {
		return web.RetryAt(), err
	}
	_, err = parseSearch(hhhtml.InitialState(doc))
	return time.Time{}, err
}

// Only successful public pages with unusable markup can switch transports.
// The browser receives public search parameters or IDs, never HTML or cookies.
func (s *Source) fallback(ctx context.Context, cards []Card) (Result, error) {
	h := s.direct
	select {
	case h.browser <- struct{}{}:
	case <-ctx.Done():
		return Result{}, ctx.Err()
	}
	defer func() { <-h.browser }()
	backup := *s
	backup.Result = Result{}
	backup.cards = cards
	h.logger.Warn("HH public markup unavailable, using Playwright", "reason", "markup_changed", "source", "hh", "page", s.segment.Page, "details", len(cards))
	err := backup.fetchBrowser(ctx)
	return backup.Result, err
}

func (s *Source) fetchHTML(ctx context.Context) error {
	h := s.direct
	if len(s.cards) == 0 {
		doc, err := h.web.Get(ctx, searchPath(s.segment))
		if err == nil {
			s.Result, err = parseSearch(hhhtml.InitialState(doc))
			if err == nil && s.directory {
				var plan Plan
				if plan.Init(append([]Group(nil), s.Result.Groups...)) != nil {
					err = hhhtml.ErrMarkup
				}
			}
		}
		if errors.Is(err, hhhtml.ErrMarkup) {
			s.Result, err = s.fallback(ctx, nil)
		}
		return err
	}
	details := make([]Detail, len(s.cards))
	for i, c := range s.cards {
		if !numericID.MatchString(c.ID) {
			return errors.New("invalid HH vacancy ID")
		}
		details[i].ID = c.ID
		doc, err := h.web.Get(ctx, "/vacancy/"+c.ID)
		if err == nil {
			details[i].Description, err = hhhtml.Description(doc, c.ID)
		}
		switch {
		case errors.Is(err, hhhtml.ErrRestrictedVacancy):
			details[i].Restricted = true
			h.logger.Info("HH vacancy skipped", "reason", "vacancy_restricted", "id", c.ID)
			continue
		case errors.Is(err, hhhtml.ErrMissing):
			continue
		case errors.Is(err, hhhtml.ErrMarkup):
			backup, err := s.fallback(ctx, []Card{c})
			if err != nil {
				return err
			}
			if len(backup.Details) == 1 && backup.Details[0].ID == c.ID && backup.Details[0].Restricted {
				details[i].Restricted = true
				h.logger.Info("HH vacancy skipped", "reason", "vacancy_restricted", "transport", "playwright", "id", c.ID)
				continue
			}
			// Old fallback check (kept commented for rollback):
			// if len(backup.Details) != 1 || backup.Details[0].ID != c.ID || backup.Details[0].Description == "" {
			// 	return errors.New("incomplete fallback details")
			// }
			if len(backup.Details) == 1 && backup.Details[0].ID == c.ID && backup.Details[0].Archived {
				details[i].Archived = true
				h.logger.Info("HH vacancy skipped", "reason", "vacancy_archived", "transport", "playwright", "id", c.ID)
				continue
			}
			if len(backup.Details) != 1 || backup.Details[0].ID != c.ID || backup.Details[0].Description == "" {
				return errors.New("incomplete fallback details")
			}
			details[i] = backup.Details[0]
		case err != nil:
			return err
		}
	}
	s.Result = Result{Details: details}
	return nil
}
