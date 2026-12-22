package hhbrowser

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// PublicSlots queries only the internal health endpoint, without sending credentials.
func (s *Source) PublicSlots(ctx context.Context) (int, error) {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimSuffix(s.url, "/vacancies")+"/health", nil)
	if err != nil {
		return 0, err
	}
	resp, err := s.client.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return 0, fmt.Errorf("health HTTP %d", resp.StatusCode)
	}
	var health struct {
		Slots int `json:"public_search_slots"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 4096)).Decode(&health); err != nil {
		return 0, err
	}
	if health.Slots < 1 {
		return 0, fmt.Errorf("public slot count unavailable")
	}
	return health.Slots, nil
}
