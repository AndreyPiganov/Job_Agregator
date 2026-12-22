package config

import (
	"fmt"
	"log/slog"
	"os"
	"strconv"
	"strings"
	"time"
)

type Config struct {
	HHRequestDelay           time.Duration
	HabrDetailWorkers        int
	HHDetailWorkers          int
	HHMaxPending             int64
	QueueAddr, QueuePassword string
	Hourly                   bool
	Sources                  []string
	Query                    string
	HHArea                   string
	TrudvsemRegion           string
	HHAccessToken            string
	HHBrowserURL             string
	HHBrowserToken           string
	HHHTMLDelay              time.Duration
	HHHTMLCooldown           time.Duration
	HHHTMLMaxVacancies       int
	HTTPUserAgent            string
	HTTPTimeout              time.Duration
	RequestDelay             time.Duration
	MaxPages                 int
	PageSize                 int
	VacancyGRPCURL           string
	GRPCTimeout              time.Duration
	Interval                 time.Duration
	SourceTimeout            time.Duration
	BatchSize                int
	LogLevel                 slog.Level
}

func Load() (Config, error) {
	cfg := Config{VacancyGRPCURL: value("VACANCY_GRPC_URL", "localhost:50051")}
	var err error
	for _, field := range []struct {
		name, fallback string
		target         *time.Duration
	}{
		{"PARSER_GRPC_TIMEOUT", "10s", &cfg.GRPCTimeout},
		{"PARSER_INTERVAL", "30m", &cfg.Interval},
		{"PARSER_SOURCE_TIMEOUT", "5m", &cfg.SourceTimeout},
		{"PARSER_HTTP_TIMEOUT", "15s", &cfg.HTTPTimeout},
		{"PARSER_REQUEST_DELAY", "1s", &cfg.RequestDelay},
		{"HH_HTML_REQUEST_DELAY", "5s", &cfg.HHHTMLDelay},
		{"HH_HTML_COOLDOWN", "1h", &cfg.HHHTMLCooldown},
	} {
		*field.target, err = time.ParseDuration(value(field.name, field.fallback))
		if err != nil || *field.target <= 0 {
			return Config{}, fmt.Errorf("%s must be a positive Go duration", field.name)
		}
	}
	if cfg.HHHTMLDelay < 5*time.Second || cfg.HHHTMLCooldown < 15*time.Minute {
		return Config{}, fmt.Errorf("HH_HTML_REQUEST_DELAY must be at least 5s and HH_HTML_COOLDOWN at least 15m")
	}
	cfg.HHHTMLMaxVacancies, err = strconv.Atoi(value("HH_HTML_MAX_VACANCIES", "20"))
	if err != nil || cfg.HHHTMLMaxVacancies < 1 || cfg.HHHTMLMaxVacancies > 100 {
		return Config{}, fmt.Errorf("HH_HTML_MAX_VACANCIES must be between 1 and 100")
	}
	cfg.BatchSize, err = strconv.Atoi(value("PARSER_BATCH_SIZE", "100"))
	if err != nil || cfg.BatchSize < 1 || cfg.BatchSize > 1000 {
		return Config{}, fmt.Errorf("PARSER_BATCH_SIZE must be between 1 and 1000")
	}
	if err := cfg.LogLevel.UnmarshalText([]byte(value("LOG_LEVEL", "info"))); err != nil {
		return Config{}, fmt.Errorf("LOG_LEVEL: %w", err)
	}
	cfg.MaxPages, err = strconv.Atoi(value("PARSER_MAX_PAGES", "3"))
	if err != nil || cfg.MaxPages < 1 || cfg.MaxPages > 20 {
		return Config{}, fmt.Errorf("PARSER_MAX_PAGES must be between 1 and 20")
	}
	cfg.PageSize, err = strconv.Atoi(value("PARSER_PAGE_SIZE", "20"))
	if err != nil || cfg.PageSize < 1 || cfg.PageSize > 100 {
		return Config{}, fmt.Errorf("PARSER_PAGE_SIZE must be between 1 and 100")
	}
	cfg.Query, cfg.HHArea, cfg.TrudvsemRegion = value("PARSER_QUERY", ""), value("HH_AREA", ""), value("TRUDVSEM_REGION", "")
	cfg.HHAccessToken, cfg.HTTPUserAgent = value("HH_ACCESS_TOKEN", ""), value("PARSER_HTTP_USER_AGENT", "")
	cfg.HHBrowserURL, cfg.HHBrowserToken = value("HH_BROWSER_URL", ""), value("HH_BROWSER_TOKEN", "")
	seen := map[string]bool{}
	for _, name := range strings.Split(value("PARSER_SOURCES", ""), ",") {
		name = strings.TrimSpace(name)
		if name == "" || seen[name] {
			continue
		}
		if name != "hh" && name != "hh_html" && name != "hh_browser" && name != "hh_hybrid" && name != "trudvsem" && name != "habr" {
			return Config{}, fmt.Errorf("unsupported parser source %q", name)
		}
		seen[name] = true
		cfg.Sources = append(cfg.Sources, name)
	}
	if workers := value("PARSER_HABR_DETAIL_WORKERS", "auto"); seen["habr"] && workers != "auto" {
		cfg.HabrDetailWorkers, err = strconv.Atoi(workers)
		if err != nil || cfg.HabrDetailWorkers < 1 || cfg.HabrDetailWorkers > 4 {
			return Config{}, fmt.Errorf("PARSER_HABR_DETAIL_WORKERS must be auto or 1 to 4")
		}
	}
	if seen["hh"] && seen["hh_html"] {
		return Config{}, fmt.Errorf("enable only one HH adapter: hh or hh_html")
	}
	if seen["hh_hybrid"] {
		cfg.HHRequestDelay, err = time.ParseDuration(value("PARSER_HH_REQUEST_DELAY", "5s"))
		if err != nil || cfg.HHRequestDelay < time.Second {
			return Config{}, fmt.Errorf("PARSER_HH_REQUEST_DELAY must be at least 1s")
		}
		cfg.HHRequestDelay = max(cfg.HHRequestDelay, cfg.RequestDelay)
	}
	if seen["hh_browser"] && seen["hh_hybrid"] {
		return Config{}, fmt.Errorf("enable only one HH queue worker")
	}
	queued := seen["hh_browser"] || seen["hh_hybrid"]
	if queued && (cfg.HHBrowserURL == "" || cfg.HHBrowserToken == "") {
		return Config{}, fmt.Errorf("HH_BROWSER_URL and HH_BROWSER_TOKEN are required for Playwright or hybrid mode")
	}
	if queued {
		if seen["hh"] || seen["hh_html"] || seen["trudvsem"] {
			return Config{}, fmt.Errorf("HH queue worker can only be combined with habr")
		}
		if workers := value("PARSER_HH_DETAIL_WORKERS", "auto"); workers != "auto" {
			cfg.HHDetailWorkers, err = strconv.Atoi(workers)
			if err != nil || cfg.HHDetailWorkers < 1 || cfg.HHDetailWorkers > 8 {
				return Config{}, fmt.Errorf("PARSER_HH_DETAIL_WORKERS must be auto or 1 to 8")
			}
		}
		cfg.HHMaxPending, err = strconv.ParseInt(value("PARSER_HH_MAX_PENDING", "3000"), 10, 64)
		if err != nil || cfg.HHMaxPending < 200 {
			return Config{}, fmt.Errorf("PARSER_HH_MAX_PENDING must be at least 200")
		}
		cfg.QueueAddr = value("PARSER_REDIS_ADDR", "localhost:6379")
		cfg.QueuePassword = os.Getenv("REDIS_PASSWORD")
		cfg.Hourly = value("HH_PARSING_HOURLY", "true") == "true"
	}
	if (seen["hh"] || seen["hh_html"] || seen["trudvsem"]) && cfg.HTTPUserAgent == "" {
		return Config{}, fmt.Errorf("PARSER_HTTP_USER_AGENT is required when sources are enabled; include application name and contact")
	}
	if strings.ContainsAny(cfg.HTTPUserAgent+cfg.HHAccessToken, "\r\n") {
		return Config{}, fmt.Errorf("invalid HTTP header configuration")
	}
	for _, field := range []struct{ name, value string }{{"HH_AREA", cfg.HHArea}, {"TRUDVSEM_REGION", cfg.TrudvsemRegion}} {
		if field.value != "" && strings.IndexFunc(field.value, func(r rune) bool { return r < '0' || r > '9' }) >= 0 {
			return Config{}, fmt.Errorf("%s must be a numeric region identifier", field.name)
		}
	}
	return cfg, nil
}

func value(name, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(name)); v != "" {
		return v
	}
	return fallback
}
