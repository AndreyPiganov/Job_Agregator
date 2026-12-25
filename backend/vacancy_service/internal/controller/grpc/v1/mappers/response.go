package mappers

import (
	"time"

	"vacancy_service/internal/entity"
	vacancyv1 "vacancy_service/internal/proto/vacancy/v1"

	"google.golang.org/protobuf/types/known/timestamppb"
)

func VacanciesToProto(vacancies []entity.Vacancy) []*vacancyv1.Vacancy {
	result := make([]*vacancyv1.Vacancy, 0, len(vacancies))
	for _, vacancy := range vacancies {
		result = append(result, VacancyToProto(vacancy))
	}
	return result
}

func VacancyToProto(vacancy entity.Vacancy) *vacancyv1.Vacancy {
	result := &vacancyv1.Vacancy{
		Id:          vacancy.ID,
		Title:       vacancy.Title,
		Description: vacancy.Description,
		CompanyId:   vacancy.CompanyID,
		Salary:      vacancy.Salary,
		SalaryFrom:  vacancy.SalaryFrom,
		SalaryTo:    vacancy.SalaryTo,
		Currency:    vacancy.Currency,
		SalaryGross: vacancy.SalaryGross,
		WorkFormat:  vacancy.WorkFormat,
		Experience:  vacancy.Experience,
		Employment:  vacancy.Employment,
		Link:        vacancy.Link,
		City:        vacancy.City,
		CreatedAt:   timestampToProto(vacancy.CreatedAt),
		UpdatedAt:   timestampToProto(vacancy.UpdatedAt),
	}
	if vacancy.Company != nil {
		result.Company = &vacancyv1.Company{
			Id:   vacancy.Company.ID,
			Name: vacancy.Company.Name,
		}
	}
	return result
}

func timestampToProto(value time.Time) *timestamppb.Timestamp {
	if value.IsZero() {
		return nil
	}
	return timestamppb.New(value)
}
