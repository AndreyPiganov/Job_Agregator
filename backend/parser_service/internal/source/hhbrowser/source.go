package hhbrowser

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	"parser_service/internal/entity"
	"parser_service/internal/source/mapping"
	"parser_service/internal/source/hhhtml"
	"parser_service/internal/usecase"
)

type Segment struct {
	Query, Area string
	Roles       []string
	Page, Tier  int
	Fresh       bool
}
type Group struct {
	Name string
	IDs  []string
}
type Card struct {
	ID, Title, Company, City, Currency string
	Roles                              []string
	Changed, Published                 int64
	From, To                           *float64
	Gross                              *bool
}
type Detail struct {
	ID, Description string
	Restricted      bool
	Archived        bool
}
type Result struct {
	Cards        []Card
	Groups       []Group
	Areas        []string
	Total, Limit int
	Next         bool
	Details      []Detail
}
type Source struct {
	direct     *hybrid
	directory  bool
	url, token string
	client     *http.Client
	segment    Segment
	cards      []Card
	Result     Result
}

var _ usecase.Source = (*Source)(nil)
var ErrBlocked = hhhtml.ErrBlocked

func New(url, token string) *Source {
	return &Source{url: strings.TrimRight(url, "/") + "/vacancies", token: token, client: &http.Client{Timeout: 4 * time.Minute, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
}
func (s Source) Page(segment Segment) *Source      { s.segment = segment; return &s }
func (s Source) Batch(cards []Card) *Source        { s.cards = cards; return &s }
func (s Source) Directory(segment Segment) *Source { s.directory = true; return s.Page(segment) }
func (s *Source) Name() string {
	if s.direct != nil {
		return "hh_hybrid"
	}
	return "hh_browser"
}
func (s *Source) Fetch(ctx context.Context, emit func([]entity.Vacancy) error) error {
	s.Result = Result{}
	var err error
	if s.direct != nil {
		err = s.fetchHTML(ctx)
	} else {
		err = s.fetchBrowser(ctx)
	}
	if err != nil {
		return err
	}
	return s.deliver(emit)
}
func (s *Source) browserOnce(ctx context.Context) error {
	p := s.segment
	body := map[string]any{"public_search": true, "query": p.Query, "area": p.Area, "page": p.Page, "fresh": p.Fresh}
	if len(p.Roles) > 0 {
		body["roles"] = p.Roles
	}
	if len(s.cards) > 0 {
		ids := []string{}
		for _, v := range s.cards {
			ids = append(ids, v.ID)
		}
		body["ids"] = ids
	}
	b, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, "POST", s.url, bytes.NewReader(b))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+s.token)
	req.Header.Set("Content-Type", "application/json")
	resp, err := s.client.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		reason := "network_error"
		if errors.Is(err, context.DeadlineExceeded) {
			reason = "timeout"
		}
		return &browserFailure{Reason: reason}
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		failure := browserFailure{}
		_ = json.NewDecoder(io.LimitReader(resp.Body, 2048)).Decode(&failure)
		failure.HTTP = resp.StatusCode
		if resp.StatusCode == 401 || resp.StatusCode == 403 {
			failure.Reason = "access_denied"
		}
		if resp.StatusCode == 503 {
			failure.Reason = "browser_busy"
		}
		if failure.Reason == "" {
			failure.Reason = "browser_error"
		}
		return &failure
	}
	if err = json.NewDecoder(io.LimitReader(resp.Body, 8<<20)).Decode(&s.Result); err != nil {
		return err
	}
	return nil
}
func (s *Source) deliver(emit func([]entity.Vacancy) error) error {
	if len(s.cards) == 0 {
		if s.Result.Cards == nil || s.Result.Limit <= 0 {
			return errors.New("invalid search page")
		}
		return nil
	}
	if len(s.Result.Details) != len(s.cards) {
		return errors.New("incomplete details")
	}
	rows := make([]entity.Vacancy, 0, len(s.cards))
	for i, v := range s.cards {
		d := s.Result.Details[i]
		if d.ID != v.ID {
			return errors.New("mismatched detail")
		}
		if strings.TrimSpace(d.Description) == "" || strings.TrimSpace(v.Title) == "" || strings.TrimSpace(v.Company) == "" {
			continue
		}
		row := entity.Vacancy{Title: cut(v.Title, 200), CompanyName: cut(v.Company, 200), City: cut(v.City, 100), Link: "https://hh.ru/vacancy/" + v.ID, Description: cut(mapping.Description(d.Description), 10000)}
		if v.Currency == "RUR" {
			v.Currency = "RUB"
		}
		if len(v.Currency) == 3 && strings.Trim(v.Currency, "ABCDEFGHIJKLMNOPQRSTUVWXYZ") == "" && (v.From != nil || v.To != nil) && (v.From == nil || *v.From >= 0) && (v.To == nil || *v.To >= 0) && (v.From == nil || v.To == nil || *v.From <= *v.To) {
			row.SalaryFrom = v.From
			row.SalaryTo = v.To
			row.Currency = &v.Currency
			row.SalaryGross = v.Gross
		}
		rows = append(rows, row)
	}
	if len(rows) > 0 {
		return emit(rows)
	}
	return nil
}
func cut(s string, n int) string {
	r := []rune(strings.TrimSpace(s))
	return string(r[:min(len(r), n)])
}
