// Package hhhtml reads public HH pages only for explicitly authorized collection.
// It does not use browser impersonation, cookies, proxy rotation or CAPTCHA solvers.
package hhhtml

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"strconv"
	"sync"
	"time"

	"parser_service/internal/entity"
	"parser_service/internal/source/mapping"
)

type Options struct {
	UserAgent    string
	Query        string
	Area         string
	MaxPages     int
	MaxVacancies int
	Timeout      time.Duration
	Delay        time.Duration
	Cooldown     time.Duration
}

type Source struct {
	options      Options
	client       *http.Client
	baseURL      string
	logger       *slog.Logger
	mu           sync.Mutex // A single source instance must never overlap its own scans.
	nextRequest  time.Time
	blockedUntil time.Time
	suspended    bool
}

func New(options Options, logger *slog.Logger) *Source {
	return &Source{
		options: options, logger: logger, baseURL: "https://hh.ru",
		client: &http.Client{Timeout: options.Timeout, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }},
	}
}

func (*Source) Name() string { return "hh_html" }

var errArchived = errors.New("archived vacancy")
var errIncompatible = errors.New("incompatible HH HTML vacancy")

func (s *Source) Fetch(ctx context.Context, emit func([]entity.Vacancy) error) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return err
	}
	if s.suspended {
		return errors.New("HH HTML source suspended after access restriction; resolve access before manually restarting")
	}
	if time.Now().Before(s.blockedUntil) {
		return errors.New("HH HTML source is cooling down; no requests sent")
	}
	seen := map[string]bool{}
	for page := 0; page < s.options.MaxPages; page++ {
		params := url.Values{"page": {strconv.Itoa(page)}, "items_on_page": {"20"}, "order_by": {"publication_time"}}
		if s.options.Query != "" {
			params.Set("text", s.options.Query)
		}
		if s.options.Area != "" {
			params.Set("area", s.options.Area)
		}
		doc, err := s.get(ctx, "/search/vacancy?"+params.Encode())
		if err != nil {
			return err
		}
		ids, next, err := parseSearch(doc)
		if err != nil {
			s.pause("")
			return err
		}
		progress := false
		for _, id := range ids {
			if seen[id] {
				continue
			}
			if len(seen) >= s.options.MaxVacancies {
				return nil
			}
			seen[id], progress = true, true
			doc, err := s.get(ctx, "/vacancy/"+id)
			if err != nil {
				var status *statusError
				if errors.As(err, &status) && (status.code == 404 || status.code == 410) {
					continue
				}
				return err
			}
			v, err := parseVacancy(doc, id)
			if errors.Is(err, errArchived) {
				continue
			}
			if errors.Is(err, errIncompatible) {
				s.logger.WarnContext(ctx, "skipping incompatible source vacancy", "source", s.Name(), "id", id, "reason", err)
				continue
			}
			if err != nil {
				s.pause("")
				return err
			}
			v, err = mapping.Normalize(v)
			if err != nil {
				s.logger.WarnContext(ctx, "skipping incompatible source vacancy", "source", s.Name(), "id", id, "reason", err)
				continue
			}
			// Emit each completed detail: a later restriction must not discard work.
			if err := ctx.Err(); err != nil {
				return err
			}
			if err := emit([]entity.Vacancy{v}); err != nil {
				return err
			}
		}
		if len(seen) >= s.options.MaxVacancies {
			s.logger.InfoContext(ctx, "source vacancy limit reached", "source", s.Name(), "max_vacancies", s.options.MaxVacancies)
			return nil
		}
		if !next {
			return nil
		}
		if !progress {
			return fmt.Errorf("HH HTML pagination made no progress")
		}
	}
	s.logger.InfoContext(ctx, "source page limit reached", "source", s.Name(), "max_pages", s.options.MaxPages)
	return nil
}
