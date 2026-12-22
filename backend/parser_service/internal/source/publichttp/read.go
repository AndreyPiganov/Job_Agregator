// Package publichttp handles paced, idempotent public HTML reads. Never log
// the raw URL, headers or response body. Callers own access and cooldown policy.
package publichttp

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"mime"
	"net"
	"net/http"
	"strings"
	"time"

	"golang.org/x/net/html"
)

const Attempts = 3

type Page struct {
	Response *http.Response
	Doc      *html.Node
	Block    string
}

func challenge(doc *html.Node) string {
	login := false
	for n := range doc.Descendants() {
		if n.Type != html.ElementNode {
			continue
		}
		for _, a := range n.Attr {
			if a.Key == "data-qa" || n.Data == "input" && a.Key == "name" || n.Data == "iframe" && a.Key == "src" || n.Data == "form" && a.Key == "action" {
				v := strings.ToLower(a.Val)
				if strings.Contains(v, "captcha") {
					return "captcha"
				}
				if n.Data == "form" && strings.Contains(v, "account/login") {
					login = true
				}
			}
		}
		if n.Data == "title" || n.Data == "h1" {
			var b strings.Builder
			for c := range n.Descendants() {
				if c.Type == html.TextNode {
					b.WriteString(c.Data)
				}
			}
			text := strings.ToLower(b.String())
			for _, k := range []string{"captcha", "капча", "подтвердите, что вы", "вы не робот", "are you human"} {
				if strings.Contains(text, k) {
					return "captcha"
				}
			}
			for _, k := range []string{"доступ ограничен", "проверка браузера", "проверка безопасности", "access denied"} {
				if strings.Contains(text, k) {
					return "access_denied"
				}
			}
			if strings.Contains(text, "вход в личный кабинет") {
				login = true
			}
		}
	}
	if login {
		return "login_required"
	}
	return ""
}

func networkReason(err error) string {
	var dns *net.DNSError
	var n net.Error
	switch {
	case errors.As(err, &n) && n.Timeout():
		return "timeout"
	case errors.As(err, &dns):
		return "dns_error"
	default:
		return "network_error"
	}
}

// Each retry gets a new permit. A server-directed delay, 429 or an access
// challenge terminates this retry loop and is handled by the source.
func Read(client *http.Client, req *http.Request, source string, limit int64, wait func(context.Context) error) (Page, error) {
	ctx := req.Context()
	log := slog.With("source", source, "transport", "html", "path", req.URL.Path, "page", req.URL.Query().Get("page"))
	for attempt := 1; ; attempt++ {
		if err := wait(ctx); err != nil {
			return Page{}, err
		}
		page, reason, retry := once(client, req, limit)
		if ctx.Err() != nil {
			return Page{}, ctx.Err()
		}
		if reason == "" {
			return page, nil
		}
		code := 0
		if page.Response != nil {
			code = page.Response.StatusCode
		}
		entry := log.With("reason", reason, "status", code, "attempt", attempt, "maxAttempts", Attempts)
		if !retry || attempt == Attempts {
			entry.Warn("public request stopped")
			if page.Response == nil {
				return Page{}, errors.New(reason)
			}
			return page, nil
		}
		backoff := time.Second << attempt
		entry.Warn("retrying public request", "retryIn", backoff.String())
		select {
		case <-ctx.Done():
			return Page{}, ctx.Err()
		case <-time.After(backoff):
		}
	}
}

func once(client *http.Client, req *http.Request, limit int64) (Page, string, bool) {
	res, err := client.Do(req.Clone(req.Context()))
	if err != nil {
		return Page{}, networkReason(err), true
	}
	defer res.Body.Close()
	page := Page{Response: res}
	status := res.StatusCode
	if status >= 300 && status < 400 {
		loc, err := res.Location()
		if err == nil {
			target := strings.ToLower(loc.Path + "?" + loc.RawQuery)
			if strings.Contains(target, "captcha") {
				page.Block = "captcha_redirect"
			}
			if strings.Contains(strings.ToLower(loc.Path), "login") {
				page.Block = "login_redirect"
			}
		}
		return page, page.Block, false
	}
	if status == 404 || status == 410 {
		return page, "", false
	}
	media, _, _ := mime.ParseMediaType(res.Header.Get("Content-Type"))
	if media == "text/html" {
		body, readErr := io.ReadAll(io.LimitReader(res.Body, limit+1))
		if status == 200 && readErr != nil {
			return Page{}, "body_read_error", true
		}
		if status == 200 && int64(len(body)) > limit {
			return Page{}, "oversize", false
		}
		if readErr == nil && int64(len(body)) <= limit {
			page.Doc, _ = html.Parse(bytes.NewReader(body))
			if page.Doc != nil {
				page.Block = challenge(page.Doc)
				if page.Block != "" {
					return page, page.Block, false
				}
			}
		}
	}
	if status == 200 {
		if page.Doc == nil {
			return Page{}, "invalid_html_response", false
		}
		return page, "", false
	}
	if status == 429 {
		return page, "rate_limited", false
	}
	if status == 401 || status == 403 || status == 451 {
		return page, "access_denied", false
	}
	transient := status == 408 || status >= 500 && status <= 599
	return page, fmt.Sprintf("http_%d", status), transient && res.Header.Get("Retry-After") == ""
}
