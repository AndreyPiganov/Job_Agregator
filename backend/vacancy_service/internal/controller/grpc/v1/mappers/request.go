package mappers

import (
	"strings"

	"vacancy_service/internal/entity"
	vacancyv1 "vacancy_service/internal/proto/vacancy/v1"
)

// ListInputFromProto maps a validated protobuf request into service input.
func ListInputFromProto(request *vacancyv1.ListVacanciesRequest) entity.ListVacanciesInput {
	var input entity.ListVacanciesInput
	if request == nil {
		return input
	}

	if request.Page != nil {
		input.Page = int(request.GetPage())
	}
	if request.ItemsPerPage != nil {
		input.ItemsPerPage = int(request.GetItemsPerPage())
	}
	input.Keyword = strings.TrimSpace(request.GetKeyword())
	input.Currency = request.GetCurrency()
	input.Source = request.GetSource()
	input.WorkFormat = request.GetWorkFormat()
	input.Experience = request.GetExperience()
	input.Employment = request.GetEmployment()
	input.Exclude = request.GetExclude()
	input.WithSalary = request.GetWithSalary()
	input.Cities = citiesFromProto(request.GetCities())
	input.SearchFields = searchFieldsFromProto(request.GetSearchFields())

	if request.MinSalary != nil {
		value := request.GetMinSalary()
		input.MinSalary = &value
	}
	if request.MaxSalary != nil {
		value := request.GetMaxSalary()
		input.MaxSalary = &value
	}

	input.Sort = sortFromProto(request.GetSort())
	input.Period = periodFromProto(request.GetPeriod())
	return input
}

// CreateInputFromProto maps a validated protobuf request into service input.
func CreateInputFromProto(request *vacancyv1.CreateVacancyRequest) entity.CreateVacancyInput {
	return createInputFromProto(request)
}

// BatchCreateInputsFromProto maps a validated protobuf batch into service inputs.
func BatchCreateInputsFromProto(request *vacancyv1.BatchCreateVacanciesRequest) []entity.CreateVacancyInput {
	inputs := make([]entity.CreateVacancyInput, 0, len(request.GetVacancies()))
	for _, vacancy := range request.GetVacancies() {
		inputs = append(inputs, createInputFromProto(vacancy))
	}
	return inputs
}

func createInputFromProto(request *vacancyv1.CreateVacancyRequest) entity.CreateVacancyInput {
	return entity.CreateVacancyInput{
		Title:       strings.TrimSpace(request.GetTitle()),
		Description: strings.TrimSpace(request.GetDescription()),
		Salary:      request.Salary,
		SalaryFrom:  request.SalaryFrom,
		SalaryTo:    request.SalaryTo,
		Currency:    request.Currency,
		SalaryGross: request.SalaryGross,
		WorkFormat:  request.WorkFormat,
		Experience:  request.Experience,
		Employment:  request.Employment,
		Link:        strings.TrimSpace(request.GetLink()),
		City:        strings.TrimSpace(request.GetCity()),
		CompanyName: strings.TrimSpace(request.GetCompanyName()),
	}
}

func citiesFromProto(values []string) []string {
	result := make([]string, 0, len(values))
	seen := make(map[string]struct{}, len(values))
	for _, value := range values {
		value = strings.TrimSpace(value)
		if _, exists := seen[value]; exists {
			continue
		}
		seen[value] = struct{}{}
		result = append(result, value)
	}
	return result
}

func searchFieldsFromProto(values []vacancyv1.VacancySearchField) []entity.VacancySearchField {
	result := make([]entity.VacancySearchField, 0, len(values))
	seen := make(map[entity.VacancySearchField]struct{}, len(values))
	for _, value := range values {
		var field entity.VacancySearchField
		switch value {
		case vacancyv1.VacancySearchField_VACANCY_SEARCH_FIELD_TITLE:
			field = entity.VacancySearchTitle
		case vacancyv1.VacancySearchField_VACANCY_SEARCH_FIELD_DESCRIPTION:
			field = entity.VacancySearchDescription
		case vacancyv1.VacancySearchField_VACANCY_SEARCH_FIELD_COMPANY_NAME:
			field = entity.VacancySearchCompanyName
		default:
			continue
		}
		if _, exists := seen[field]; exists {
			continue
		}
		seen[field] = struct{}{}
		result = append(result, field)
	}
	return result
}

func sortFromProto(value vacancyv1.VacancySort) entity.VacancySort {
	switch value {
	case vacancyv1.VacancySort_VACANCY_SORT_UNSPECIFIED:
		return ""
	case vacancyv1.VacancySort_VACANCY_SORT_DATE_DESC:
		return entity.VacancySortDateDesc
	case vacancyv1.VacancySort_VACANCY_SORT_DATE_ASC:
		return entity.VacancySortDateAsc
	case vacancyv1.VacancySort_VACANCY_SORT_SALARY_DESC:
		return entity.VacancySortSalaryDesc
	case vacancyv1.VacancySort_VACANCY_SORT_SALARY_ASC:
		return entity.VacancySortSalaryAsc
	default:
		return ""
	}
}

func periodFromProto(value vacancyv1.VacancyPeriod) entity.VacancyPeriod {
	switch value {
	case vacancyv1.VacancyPeriod_VACANCY_PERIOD_UNSPECIFIED:
		return ""
	case vacancyv1.VacancyPeriod_VACANCY_PERIOD_DAY:
		return entity.VacancyPeriodDay
	case vacancyv1.VacancyPeriod_VACANCY_PERIOD_THREE_DAYS:
		return entity.VacancyPeriodThreeDays
	case vacancyv1.VacancyPeriod_VACANCY_PERIOD_WEEK:
		return entity.VacancyPeriodWeek
	default:
		return ""
	}
}
