package config

import (
	"testing"
	"time"
)

func clearConfig(t *testing.T) {
	t.Helper()
	for _, key := range []string{"HH_HTML_REQUEST_DELAY", "HH_HTML_COOLDOWN", "HH_HTML_MAX_VACANCIES"} {
		t.Setenv(key, "")
	}
	for _, key := range []string{"VACANCY_GRPC_URL", "PARSER_GRPC_TIMEOUT", "PARSER_INTERVAL", "PARSER_SOURCE_TIMEOUT", "PARSER_BATCH_SIZE", "LOG_LEVEL", "PARSER_SOURCES", "PARSER_HTTP_TIMEOUT", "PARSER_REQUEST_DELAY", "PARSER_HTTP_USER_AGENT", "HH_ACCESS_TOKEN", "HH_AREA", "TRUDVSEM_REGION", "PARSER_QUERY", "PARSER_MAX_PAGES", "PARSER_PAGE_SIZE"} {
		t.Setenv(key, "")
	}
}

func TestDefaults(t *testing.T) {
	clearConfig(t)
	cfg, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.VacancyGRPCURL != "localhost:50051" || cfg.BatchSize != 100 || cfg.Interval != 30*time.Minute || cfg.GRPCTimeout != 10*time.Second || cfg.SourceTimeout != 5*time.Minute {
		t.Fatalf("unexpected defaults: %+v", cfg)
	}
}

func TestInvalidConfig(t *testing.T) {
	for _, test := range []struct{ key, value string }{
		{"PARSER_INTERVAL", "0s"}, {"PARSER_INTERVAL", "no-duration"},
		{"PARSER_SOURCE_TIMEOUT", "-1s"}, {"PARSER_GRPC_TIMEOUT", "0s"},
		{"PARSER_BATCH_SIZE", "1001"}, {"PARSER_BATCH_SIZE", "0"}, {"PARSER_BATCH_SIZE", "abc"}, {"LOG_LEVEL", "unknown"},
		{"PARSER_SOURCES", "habr"}, {"PARSER_SOURCES", "hh"}, {"PARSER_MAX_PAGES", "21"}, {"PARSER_PAGE_SIZE", "101"}, {"PARSER_REQUEST_DELAY", "0s"}, {"HH_AREA", "../1"},
		{"HH_HTML_REQUEST_DELAY", "4s"}, {"HH_HTML_COOLDOWN", "14m"}, {"HH_HTML_MAX_VACANCIES", "0"}, {"HH_HTML_MAX_VACANCIES", "101"},
	} {
		t.Run(test.key+"/"+test.value, func(t *testing.T) {
			clearConfig(t)
			t.Setenv(test.key, test.value)
			if _, err := Load(); err == nil {
				t.Fatal("accepted invalid config")
			}
		})
	}
}

func TestHTMLSourceConfig(t *testing.T) {
	clearConfig(t)
	t.Setenv("PARSER_HTTP_USER_AGENT", "JobAggregator/1.0 (contact@example.com)")
	t.Setenv("PARSER_SOURCES", "hh_html,trudvsem")
	cfg, err := Load()
	if err != nil || cfg.HHHTMLDelay != 5*time.Second || cfg.HHHTMLCooldown != time.Hour || cfg.HHHTMLMaxVacancies != 20 || len(cfg.Sources) != 2 {
		t.Fatalf("unexpected HTML config: %+v, %v", cfg, err)
	}
	t.Setenv("PARSER_SOURCES", "hh,hh_html")
	if _, err := Load(); err == nil {
		t.Fatal("simultaneous HH adapters allowed")
	}
}

func TestEnabledSources(t *testing.T) {
	clearConfig(t)
	t.Setenv("PARSER_SOURCES", "hh, trudvsem,hh")
	t.Setenv("PARSER_HTTP_USER_AGENT", "JobAggregator/1.0 (contact@example.com)")
	cfg, err := Load()
	if err != nil || len(cfg.Sources) != 2 || cfg.Sources[1] != "trudvsem" {
		t.Fatalf("got %+v, %v", cfg, err)
	}
}
