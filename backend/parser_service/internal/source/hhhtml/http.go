package hhhtml

import (
	"context"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"strconv"
	"strings"
	"time"

	"golang.org/x/net/html"
)

const maxBodySize = 8 << 20

type statusError struct{ code int }

func (e *statusError) Error() string { return fmt.Sprintf("HH HTML HTTP status %d", e.code) }

// get is called serially under Fetch's lock. No response bodies or URLs in errors.
func (s *Source) get(ctx context.Context, path string) (*html.Node, error) {
	if wait := time.Until(s.nextRequest); wait > 0 {
		timer := time.NewTimer(wait)
		defer timer.Stop()
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-timer.C:
		}
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.baseURL+path, nil)
	if err != nil {
		return nil, errors.New("invalid HH HTML request")
	}
	req.Header.Set("User-Agent", s.options.UserAgent)
	req.Header.Set("Accept", "text/html")
	// Spacing starts after the response is consumed, not at request start.
	defer func() { s.nextRequest = time.Now().Add(s.options.Delay) }()
	resp, err := s.client.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		s.pause("")
		return nil, errors.New("HH HTML network error or request timeout")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		switch resp.StatusCode {
		case 401, 403:
			s.suspended = true
		case 404, 410:
			// Disappeared detail is not an access restriction.
		default:
			if strings.Contains(strings.ToLower(resp.Header.Get("Location")), "captcha") || strings.Contains(strings.ToLower(resp.Header.Get("Location")), "account/login") {
				s.suspended = true
			} else {
				s.pause(resp.Header.Get("Retry-After"))
			}
		}
		return nil, &statusError{code: resp.StatusCode}
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxBodySize+1))
	if err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		s.pause("")
		return nil, errors.New("cannot read HH HTML response")
	}
	if len(body) > maxBodySize {
		s.pause("")
		return nil, errors.New("HH HTML response exceeds 8 MiB")
	}
	media, _, err := mime.ParseMediaType(resp.Header.Get("Content-Type"))
	if err != nil || media != "text/html" {
		s.pause("")
		return nil, errors.New("HH returned non-HTML content")
	}
	doc, err := html.Parse(strings.NewReader(string(body)))
	if err != nil {
		s.pause("")
		return nil, errors.New("cannot parse HH HTML")
	}
	if restricted(doc) {
		s.suspended = true
		return nil, errors.New("HH HTML access challenge detected; source suspended")
	}
	return doc, nil
}

// Respect Retry-After across cycles without sleeping the whole worker. Oversized
// values fail closed; we never shorten a server-specified waiting period.
func (s *Source) pause(retryAfter string) {
	until := time.Now().Add(s.options.Cooldown)
	if retryAfter != "" {
		if seconds, err := strconv.ParseUint(retryAfter, 10, 64); err == nil {
			if seconds > uint64((1<<63-1)/int64(time.Second)) {
				s.suspended = true
				return
			}
			if at := time.Now().Add(time.Duration(seconds) * time.Second); at.After(until) {
				until = at
			}
		} else if at, err := http.ParseTime(retryAfter); err == nil {
			if at.After(until) {
				until = at
			}
		} else {
			s.suspended = true
			return
		}
	}
	if until.After(s.blockedUntil) {
		s.blockedUntil = until
	}
}

func restricted(doc *html.Node) bool {
	return first(doc, func(n *html.Node) bool {
		if n.Type != html.ElementNode {
			return false
		}
		qa := strings.ToLower(attr(n, "data-qa"))
		if strings.Contains(qa, "captcha") {
			return true
		}
		if n.Data == "input" {
			name := strings.ToLower(attr(n, "name"))
			if strings.Contains(name, "captcha") {
				return true
			}
		}
		if n.Data == "form" {
			action := strings.ToLower(attr(n, "action"))
			if strings.Contains(action, "captcha") || strings.Contains(action, "account/login") {
				return true
			}
		}
		if n.Data == "title" || n.Data == "h1" {
			text := strings.ToLower(nodeText(n))
			for _, marker := range []string{"captcha", "доступ ограничен", "подтвердите, что вы", "проверка браузера", "access denied", "are you human", "вход в личный кабинет"} {
				if strings.Contains(text, marker) {
					return true
				}
			}
		}
		return false
	}) != nil
}
