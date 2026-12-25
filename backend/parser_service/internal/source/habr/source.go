package habr

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/net/html"
	"parser_service/internal/entity"
	"parser_service/internal/source/mapping"
	"parser_service/internal/source/publichttp"
	"parser_service/internal/usecase"
)

const origin = "https://career.habr.com"

var vacancyPath = regexp.MustCompile("^/vacancies/[1-9][0-9]{0,17}$")
var ErrBlocked = errors.New("Habr access suspended until manual review and restart")
var errGone = errors.New("vacancy removed")

type Source struct {
	client       *http.Client
	logger       *slog.Logger
	agent, query string
	delay        time.Duration
	maxWorkers   int
	crawl        sync.Mutex
	mu           sync.Mutex // protects nextRequest and blocked during a page
	nextRequest  time.Time
	seen         map[string]version
	blocked      bool
}
type version struct {
	stamp   string
	expires time.Time
}

var _ usecase.Source = (*Source)(nil)

func New(agent, query string, timeout, delay time.Duration, maxWorkers int, logger *slog.Logger) *Source {
	if agent == "" {
		agent = "JobAggregator/1.0"
	}
	return &Source{maxWorkers: maxWorkers, agent: agent, query: query, delay: max(delay, time.Second), logger: logger,
		seen:   make(map[string]version),
		client: &http.Client{Timeout: timeout, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
}

func (*Source) Name() string { return "habr" }

// One crawl at a time with concurrent detail requests. Cache only batches acknowledged by the writer.
// Refresh daily even if the listing timestamp did not change.
func (s *Source) Fetch(ctx context.Context, emit func([]entity.Vacancy) error) error {
	s.crawl.Lock()
	defer s.crawl.Unlock()
	if s.blocked {
		return ErrBlocked
	}
	s.logger.Info("Habr crawl started", "workers", workerCount(runtime.GOMAXPROCS(0), s.maxWorkers), "interval", s.delay.String())
	now := time.Now()
	for path, v := range s.seen {
		if !now.Before(v.expires) {
			delete(s.seen, path)
		}
	}
	visited := map[string]bool{}
	for page := 1; ; page++ {
		params := url.Values{"type": {"all"}, "page": {strconv.Itoa(page)}}
		if s.query != "" {
			params.Set("q", s.query)
		}
		doc, err := s.load(ctx, "/vacancies?"+params.Encode())
		if err != nil {
			return fmt.Errorf("Habr list page %d: %w", page, err)
		}
		cards, next := listing(doc)
		if len(cards) == 0 {
			if s.query != "" && !next {
				return nil
			}
			return fmt.Errorf("Habr list page %d has no recognizable cards", page)
		}
		fresh := 0
		var pending []card
		for _, c := range cards {
			if visited[c.path] {
				continue
			}
			visited[c.path] = true
			fresh++
			if c.stamp != "" && s.seen[c.path].stamp == c.stamp {
				continue
			}
			pending = append(pending, c)
		}
		added, err := s.details(ctx, pending, emit)
		if err != nil {
			return err
		}
		s.logger.Info("Habr page imported", "page", page, "cards", len(cards), "saved", added, "finished", !next)
		if !next {
			return nil
		}
		if fresh == 0 {
			return errors.New("Habr pagination repeated a page")
		}
	}
}

func (s *Source) load(ctx context.Context, path string) (*html.Node, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, origin+path, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", s.agent)
	page, err := publichttp.Read(s.client, req, "habr", 4<<20, s.waitTurn)
	if err != nil {
		return nil, err
	}
	if page.Block != "" {
		return nil, fmt.Errorf("%w: %s", s.suspend(), page.Block)
	}
	res := page.Response
	switch res.StatusCode {
	case 401, 403, 451:
		return nil, fmt.Errorf("%w: HTTP %d", s.suspend(), res.StatusCode)
	case 404, 410:
		return nil, errGone
	case 200:
		return page.Doc, nil
	default:
		if res.StatusCode == http.StatusTooManyRequests {
			s.postpone(time.Now().Add(time.Minute))
		}
		retry := res.Header.Get("Retry-After")
		if n, err := strconv.ParseUint(retry, 10, 32); err == nil {
			s.postpone(time.Now().Add(time.Duration(n) * time.Second))
		} else if t, err := http.ParseTime(retry); err == nil {
			s.postpone(t)
		}
		return nil, fmt.Errorf("Habr HTTP %d", res.StatusCode)
	}
}

type card struct{ path, stamp string }

func attr(n *html.Node, key string) string {
	for _, a := range n.Attr {
		if a.Key == key {
			return a.Val
		}
	}
	return ""
}
func hasClass(n *html.Node, name string) bool {
	for _, v := range strings.Fields(attr(n, "class")) {
		if v == name {
			return true
		}
	}
	return false
}

func listing(doc *html.Node) ([]card, bool) {
	var cards []card
	next := false
	for n := range doc.Descendants() {
		if n.Type != html.ElementNode {
			continue
		}
		if n.Data == "a" && attr(n, "rel") == "next" {
			next = true
		}
		if !hasClass(n, "vacancy-card") {
			continue
		}
		var c card
		for el := range n.Descendants() {
			if el.Data == "time" {
				c.stamp = attr(el, "datetime")
			}
			if el.Data == "a" && hasClass(el, "vacancy-card__title-link") {
				c.path = attr(el, "href")
			}
		}
		if vacancyPath.MatchString(c.path) {
			cards = append(cards, c)
		}
	}
	return cards, next
}

type location struct{ Address json.RawMessage }

func city(raw json.RawMessage) string {
	var locations []location
	if json.Unmarshal(raw, &locations) != nil {
		var single location
		if json.Unmarshal(raw, &single) != nil {
			return ""
		}
		locations = []location{single}
	}
	for _, loc := range locations {
		var name string
		if json.Unmarshal(loc.Address, &name) != nil {
			var address struct{ AddressLocality string }
			if json.Unmarshal(loc.Address, &address) == nil {
				name = address.AddressLocality
			}
		}
		if name != "" && !strings.ContainsAny(name, ",0123456789") && !strings.EqualFold(name, "Remote") && !strings.EqualFold(name, "Удалённо") {
			return name
		}
	}
	return ""
}

func posting(doc *html.Node, path string) (entity.Vacancy, error) {
	for n := range doc.Descendants() {
		if n.Data != "script" || attr(n, "type") != "application/ld+json" || n.FirstChild == nil {
			continue
		}
		var job struct {
			Kind                    string `json:"@type"`
			Title, Description      string
			HiringOrganization      struct{ Name string }
			JobLocation, BaseSalary json.RawMessage
			JobLocationType         string          `json:"jobLocationType"`
			EmploymentType          json.RawMessage `json:"employmentType"`
		}
		if json.Unmarshal([]byte(n.FirstChild.Data), &job) != nil || job.Kind != "JobPosting" {
			continue
		}
		v := entity.Vacancy{Title: job.Title, CompanyName: job.HiringOrganization.Name, Description: job.Description, Link: origin + path, City: city(job.JobLocation)}
		if job.JobLocationType != "" {
			v.WorkFormat = mapping.NormalizeWorkFormat(job.JobLocationType)
		}
		if len(job.EmploymentType) > 0 {
			var single string
			if json.Unmarshal(job.EmploymentType, &single) == nil {
				v.Employment = mapping.NormalizeEmployment(single)
			} else {
				var many []string
				if json.Unmarshal(job.EmploymentType, &many) == nil {
					for _, item := range many {
						if norm := mapping.NormalizeEmployment(item); norm != nil {
							v.Employment = norm
							break
						}
					}
				}
			}
		}
		var salary struct {
			Currency string
			Value    struct {
				UnitText                  string
				MinValue, MaxValue, Value *float64
			}
		}
		if json.Unmarshal(job.BaseSalary, &salary) == nil && strings.EqualFold(salary.Value.UnitText, "MONTH") {
			v.SalaryFrom, v.SalaryTo = salary.Value.MinValue, salary.Value.MaxValue
			if v.SalaryFrom == nil && v.SalaryTo == nil {
				v.SalaryFrom, v.SalaryTo = salary.Value.Value, salary.Value.Value
			}
			v.Currency = &salary.Currency
		}
		return mapping.Normalize(v)
	}
	return entity.Vacancy{}, errors.New("missing Habr JobPosting")
}
