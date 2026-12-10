package trudvsem

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/url"
	"strconv"
	"strings"

	"parser_service/internal/entity"
	"parser_service/internal/source/httpjson"
	"parser_service/internal/source/mapping"
	"parser_service/internal/usecase"
)

type Source struct {
	client                 *httpjson.Client
	baseURL, query, region string
	maxPages, pageSize     int
	logger                 *slog.Logger
}

var _ usecase.Source = (*Source)(nil)

func New(client *httpjson.Client, baseURL, query, region string, maxPages, pageSize int, logger *slog.Logger) *Source {
	return &Source{client: client, baseURL: strings.TrimRight(baseURL, "/"), query: query, region: region, maxPages: maxPages, pageSize: pageSize, logger: logger}
}
func (*Source) Name() string { return "trudvsem" }

// The open-data API returns numeric fields both as JSON numbers and strings.
type number struct{ Value *float64 }

func (n *number) UnmarshalJSON(data []byte) error {
	var value any
	if err := json.Unmarshal(data, &value); err != nil {
		return err
	}
	if value == nil || value == "" {
		n.Value = nil
		return nil
	}
	switch v := value.(type) {
	case float64:
		n.Value = &v
	case string:
		amount, err := strconv.ParseFloat(v, 64)
		if err != nil {
			return fmt.Errorf("invalid source number")
		}
		n.Value = &amount
	default:
		return fmt.Errorf("invalid source number type")
	}
	return nil
}

type vacancy struct {
	ID           string                `json:"id"`
	Title        string                `json:"job-name"`
	Description  string                `json:"duty"`
	Requirements string                `json:"requirements"`
	Benefits     string                `json:"benefit"`
	Link         string                `json:"vac_url"`
	Currency     string                `json:"currency"`
	SalaryMin    number                `json:"salary_min"`
	SalaryMax    number                `json:"salary_max"`
	Company      struct{ Name string } `json:"company"`
	Addresses    struct {
		Address []struct {
			Location string `json:"location"`
		} `json:"address"`
	} `json:"addresses"`
}

func (s *Source) Fetch(ctx context.Context, emit func([]entity.Vacancy) error) error {
	for page := 0; page < s.maxPages; page++ {
		params := url.Values{"offset": {strconv.Itoa(page)}, "limit": {strconv.Itoa(s.pageSize)}}
		if s.query != "" {
			params.Set("text", s.query)
		}
		path := "/vacancies"
		if s.region != "" {
			path += "/region/" + url.PathEscape(s.region)
		}
		var result struct {
			Status  json.RawMessage
			Results *struct{ Vacancies []struct{ Vacancy vacancy } }
		}
		if err := s.client.Get(ctx, s.baseURL+path+"?"+params.Encode(), &result); err != nil {
			return err
		}
		if string(result.Status) != `"200"` && string(result.Status) != "200" {
			return fmt.Errorf("Trudvsem returned unsuccessful application status")
		}
		if result.Results == nil || result.Results.Vacancies == nil {
			return fmt.Errorf("Trudvsem response is missing results/vacancies")
		}
		if len(result.Results.Vacancies) == 0 {
			return nil
		}
		batch := make([]entity.Vacancy, 0, len(result.Results.Vacancies))
		for _, item := range result.Results.Vacancies {
			v, err := mapVacancy(item.Vacancy)
			if err != nil {
				s.logger.WarnContext(ctx, "skipping incompatible source vacancy", "source", s.Name(), "id", item.Vacancy.ID, "reason", err)
				continue
			}
			batch = append(batch, v)
		}
		if len(batch) > 0 {
			if err := emit(batch); err != nil {
				return err
			}
		}
		if len(result.Results.Vacancies) < s.pageSize {
			return nil
		}
	}
	s.logger.InfoContext(ctx, "source page limit reached", "source", s.Name(), "max_pages", s.maxPages)
	return nil
}

func mapVacancy(v vacancy) (entity.Vacancy, error) {
	link, err := url.Parse(v.Link)
	if err != nil || (link.Hostname() != "trudvsem.ru" && link.Hostname() != "www.trudvsem.ru") {
		return entity.Vacancy{}, fmt.Errorf("unexpected vacancy link host")
	}
	link.Scheme, link.Host, link.RawQuery, link.Fragment = "https", "trudvsem.ru", "", ""
	// Location is a full address, not necessarily a city. Preserve it in the
	// description; never substitute a region or full address for the city field.
	description := v.Description
	if v.Requirements != "" {
		description += "\nТребования: " + v.Requirements
	}
	if v.Benefits != "" {
		description += "\nУсловия: " + v.Benefits
	}
	if mapping.Text(description) == "" {
		return entity.Vacancy{}, fmt.Errorf("vacancy description is missing")
	}
	for _, address := range v.Addresses.Address {
		if strings.TrimSpace(address.Location) != "" {
			description += "\nМесто работы: " + address.Location
		}
	}
	result := entity.Vacancy{Title: v.Title, Description: description, CompanyName: v.Company.Name, Link: link.String(), SalaryFrom: v.SalaryMin.Value, SalaryTo: v.SalaryMax.Value, Currency: &v.Currency}
	return mapping.Normalize(result)
}
