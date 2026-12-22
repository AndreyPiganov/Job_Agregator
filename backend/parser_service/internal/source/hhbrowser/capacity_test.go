package hhbrowser

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestCapacity(t *testing.T) {
	for _, body := range []string{`{"status":"ok","public_search_slots":4}`, `{"status":"ok"}`, `{"public_search_slots":-1}`} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method != "GET" || r.URL.Path != "/health" || r.Header.Get("Authorization") != "" {
				t.Error("wrong health request")
			}
			w.Write([]byte(body))
		}))
		slots, err := New(srv.URL+"/", "test").PublicSlots(t.Context())
		srv.Close()
		if body == `{"status":"ok","public_search_slots":4}` {
			if slots != 4 || err != nil {
				t.Fatal(slots, err)
			}
		} else if err == nil {
			t.Error("invalid capacity accepted")
		}
	}
}
