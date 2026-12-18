// Package httpjson provides bounded, rate-limited reads for source adapters.
package httpjson

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"sync"
	"time"
)

const maxBodySize = 8 << 20

type StatusError struct{ Code int }

func (e *StatusError) Error() string { return fmt.Sprintf("source HTTP status %d", e.Code) }

type Client struct {
	http      *http.Client
	userAgent string
	token     string
	delay     time.Duration
	mu        sync.Mutex
	next      time.Time
}

func New(timeout, delay time.Duration, userAgent, token string) *Client {
	return &Client{http: &http.Client{Timeout: timeout, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}, delay: delay, userAgent: userAgent, token: token}
}

func (c *Client) Get(ctx context.Context, address string, target any) error {
	for attempt := 0; attempt < 3; attempt++ {
		if err := c.throttle(ctx); err != nil {
			return err
		}
		request, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
		if err != nil {
			return fmt.Errorf("invalid source URL")
		}
		request.Header.Set("User-Agent", c.userAgent)
		request.Header.Set("Accept", "application/json")
		if c.token != "" {
			request.Header.Set("Authorization", "Bearer "+c.token)
		}
		response, err := c.http.Do(request)
		if err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			// Do not include the URL, headers or response body in logs.
			return fmt.Errorf("source HTTP request failed (network error or request timeout)")
		}
		if response.StatusCode != http.StatusOK {
			_ = response.Body.Close()
			statusErr := &StatusError{Code: response.StatusCode}
			if attempt == 2 || (response.StatusCode != 429 && response.StatusCode < 500) {
				return statusErr
			}
			delay := time.Second << attempt
			if header := response.Header.Get("Retry-After"); header != "" {
				if seconds, err := strconv.Atoi(header); err == nil && seconds >= 0 {
					if seconds > 30 {
						return statusErr
					}
					delay = max(delay, time.Duration(seconds)*time.Second)
				} else if at, err := http.ParseTime(header); err == nil {
					delay = max(delay, time.Until(at))
				} else {
					return statusErr
				}
			}
			if delay > 30*time.Second {
				return statusErr
			}
			if err := wait(ctx, delay); err != nil {
				return err
			}
			continue
		}
		body, err := io.ReadAll(io.LimitReader(response.Body, maxBodySize+1))
		_ = response.Body.Close()
		if err != nil {
			return fmt.Errorf("read source response: %w", err)
		}
		if len(body) > maxBodySize {
			return fmt.Errorf("source response exceeds %d bytes", maxBodySize)
		}
		if err := json.Unmarshal(body, target); err != nil {
			return fmt.Errorf("invalid source JSON: %w", err)
		}
		return nil
	}
	return nil
}

func (c *Client) throttle(ctx context.Context) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if err := wait(ctx, time.Until(c.next)); err != nil {
		return err
	}
	c.next = time.Now().Add(c.delay)
	return nil
}

func wait(ctx context.Context, delay time.Duration) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if delay <= 0 {
		return nil
	}
	timer := time.NewTimer(delay)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}
