package hhhtml

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"golang.org/x/net/html"
	"parser_service/internal/source/mapping"
	"parser_service/internal/source/publichttp"
)

// PublicClient shares one request budget across all workers of the Redis queue.
// The standalone hh_html source still uses its sequential, post-response delay.
type PublicClient struct{ source *Source }

var ErrBlocked = errors.New("HH access paused")
var ErrCooling = errors.New("HH requests cooling down")
var ErrRestrictedVacancy = errors.New("restricted HH vacancy")
var ErrMissing = errors.New("HH vacancy gone")
var ErrMarkup = errors.New("unsupported public HH markup")

// Forbidden marks only a plain public HTTP 403. Challenges, login pages
// and unexpected redirects remain manual stops. Never log the query string.
type Forbidden struct {
	Path      string
	NotBefore time.Time
}

func (e *Forbidden) Error() string { return "HH access paused: HTTP 403" }
func (e *Forbidden) Unwrap() error { return ErrBlocked }

func (p *PublicClient) RetryAt() time.Time {
	s := p.source
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.blockedUntil
}

func NewPublicClient(opts Options, transport http.RoundTripper) *PublicClient {
	if opts.UserAgent == "" {
		opts.UserAgent = "JobAggregator/1.0"
	}
	opts.Delay = max(time.Second, opts.Delay)
	opts.Cooldown = max(15*time.Minute, opts.Cooldown)
	source := New(opts, nil)
	source.client.Transport = transport
	return &PublicClient{source: source}
}

// Every request, including redirects and a browser fallback, consumes a turn.
func (p *PublicClient) Wait(ctx context.Context) error {
	s := p.source
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		s.mu.Lock()
		if s.suspended {
			s.mu.Unlock()
			return ErrBlocked
		}
		if time.Now().Before(s.blockedUntil) {
			s.mu.Unlock()
			return ErrCooling
		}
		wait := time.Until(s.nextRequest)
		if wait <= 0 {
			s.nextRequest = time.Now().Add(s.options.Delay)
			s.mu.Unlock()
			return nil
		}
		s.mu.Unlock()
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(wait):
		}
	}
}

func (p *PublicClient) Stop() error {
	p.source.mu.Lock()
	defer p.source.mu.Unlock()
	p.source.suspended = true
	return ErrBlocked
}
func (p *PublicClient) Cooldown(retry string, reason string) error {
	s := p.source
	s.mu.Lock()
	defer s.mu.Unlock()
	s.pause(retry)
	if s.suspended {
		return ErrBlocked
	}
	return fmt.Errorf("%w until %s (%s)", ErrCooling, s.blockedUntil.UTC().Format(time.RFC3339), reason)
}

var regionalHost = regexp.MustCompile("^(?:[a-z0-9-]+[.])?hh[.]ru$")

// Only follow regional redirects to the exact same public page.
func validRedirect(u *url.URL, path string) bool {
	return u != nil && u.Scheme == "https" && u.User == nil && regionalHost.MatchString(u.Host) && u.EscapedPath() == path &&
		!strings.Contains(strings.ToLower(u.RawQuery), "captcha")
}

func (p *PublicClient) Get(ctx context.Context, path string) (*html.Node, error) {
	s := p.source
	u, err := url.Parse(s.baseURL + path)
	if err != nil || u.Host != "hh.ru" || u.User != nil || u.Fragment != "" || (u.Path != "/search/vacancy" && !vacancyPath.MatchString(u.Path)) {
		return nil, errors.New("invalid public HH path")
	}
	for hop := 0; ; hop++ {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
		if err != nil {
			return nil, errors.New("invalid public HH request")
		}
		req.Header.Set("Accept", "text/html")
		req.Header.Set("User-Agent", s.options.UserAgent)
		page, err := publichttp.Read(s.client, req, "hh", maxBodySize, p.Wait)
		if err != nil {
			if ctx.Err() != nil || errors.Is(err, ErrBlocked) || errors.Is(err, ErrCooling) {
				return nil, err
			}
			return nil, p.Cooldown("", err.Error())
		}
		if page.Block != "" {
			return nil, fmt.Errorf("%w: %s", p.Stop(), page.Block)
		}
		resp := page.Response
		if resp.StatusCode >= 300 && resp.StatusCode < 400 {
			dest, err := resp.Location()
			if hop >= 2 || err != nil || !validRedirect(dest, u.Path) {
				return nil, fmt.Errorf("%w: unexpected_redirect HTTP %d", p.Stop(), resp.StatusCode)
			}
			u = dest
			continue
		}
		switch resp.StatusCode {
		case http.StatusForbidden:
			// A vacancy may have employer-specific visibility. Login and
			// challenge pages were handled above, before checking HTTP status.
			if vacancyPath.MatchString(u.Path) && resp.Header.Get("Retry-After") == "" {
				return nil, ErrRestrictedVacancy
			}
			s.mu.Lock()
			s.pause(resp.Header.Get("Retry-After"))
			manual := s.suspended
			s.suspended = true
			until := s.blockedUntil
			s.mu.Unlock()
			if manual {
				return nil, ErrBlocked
			}
			return nil, &Forbidden{Path: path, NotBefore: until}
		case 401, 451:
			return nil, fmt.Errorf("%w: HTTP %d", p.Stop(), resp.StatusCode)
		case 404, 410:
			if vacancyPath.MatchString(u.Path) {
				return nil, ErrMissing
			}
			return nil, fmt.Errorf("HH search HTTP %d", resp.StatusCode)
		case 200:
			return page.Doc, nil
		default:
			return nil, p.Cooldown(resp.Header.Get("Retry-After"), fmt.Sprintf("HTTP %d", resp.StatusCode))
		}
	}
}

func InitialState(doc *html.Node) string {
	state := first(doc, func(n *html.Node) bool { return n.Data == "template" && attr(n, "id") == "HH-Lux-InitialState" })
	if state == nil {
		return ""
	}
	return nodeText(state)
}

// Metadata (including monthly salary) is already in the queued search card.
func Description(doc *html.Node, id string) (string, error) {
	if first(doc, func(n *html.Node) bool {
		return n.Data == "h1" && strings.EqualFold(strings.Join(strings.Fields(nodeText(n)), " "), "У вас нет доступа к этой вакансии")
	}) != nil {
		return "", ErrRestrictedVacancy
	}
	// Old archive check (kept commented for rollback):
	// if first(doc, func(n *html.Node) bool { return attr(n, "data-qa") == "vacancy-archive-message" }) != nil {
	// 	return "", ErrMissing
	// }
	if isArchivedVacancy(doc) {
		return "", ErrMissing
	}
	var text string
	walk(doc, func(n *html.Node) {
		if text != "" || n.Data != "script" || attr(n, "type") != "application/ld+json" {
			return
		}
		obj := findPosting(json.RawMessage(nodeText(n)))
		if obj == nil {
			return
		}
		var link, desc string
		_ = json.Unmarshal(obj["url"], &link)
		if link != "" && vacancyID(link) != id {
			return
		}
		if json.Unmarshal(obj["description"], &desc) == nil {
			text = mapping.Description(desc)
		}
	})
	if text != "" {
		return text, nil
	}
	block := first(doc, func(n *html.Node) bool { return attr(n, "data-qa") == "vacancy-description" })
	if block != nil {
		var body strings.Builder
		if html.Render(&body, block) == nil {
			text = mapping.Description(body.String())
		}
	}
	if text == "" {
		return "", ErrMarkup
	}
	return text, nil
}
