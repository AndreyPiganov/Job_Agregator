package persistent

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"vacancy_service/internal/entity"
	"vacancy_service/internal/repo"
	"vacancy_service/internal/repo/persistent/db"
)

// VacancyRepository is the PostgreSQL adapter for the application repository port.
type VacancyRepository struct {
	pool    *pgxpool.Pool
	queries *db.Queries
}

var _ repo.VacancyRepository = (*VacancyRepository)(nil)

func NewVacancyRepository(pool *pgxpool.Pool) *VacancyRepository {
	return &VacancyRepository{
		pool:    pool,
		queries: db.New(pool),
	}
}

func (r *VacancyRepository) GetByID(ctx context.Context, id int64) (entity.Vacancy, error) {
	row, err := r.queries.GetVacancyByID(ctx, int32(id))
	if errors.Is(err, pgx.ErrNoRows) {
		return entity.Vacancy{}, entity.ErrVacancyNotFound
	}
	if err != nil {
		return entity.Vacancy{}, fmt.Errorf("get vacancy by id %d: %w", id, err)
	}

	return vacancyFromJoinRow(row.Vacancy, row.Company), nil
}

func (r *VacancyRepository) Upsert(ctx context.Context, vacancy entity.Vacancy) (entity.Vacancy, error) {
	vacancies, err := r.UpsertBatch(ctx, []entity.Vacancy{vacancy})
	if err != nil {
		return entity.Vacancy{}, err
	}
	return vacancies[0], nil
}

func (r *VacancyRepository) UpsertBatch(ctx context.Context, inputs []entity.Vacancy) ([]entity.Vacancy, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin vacancy batch transaction: %w", err)
	}
	defer func() {
		rollbackCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
		defer cancel()
		_ = tx.Rollback(rollbackCtx)
	}()

	queries := r.queries.WithTx(tx)
	vacancies := make([]entity.Vacancy, 0, len(inputs))

	for _, input := range inputs {
		if input.Company == nil {
			return nil, errors.New("upsert vacancy: company is required")
		}
		companyID, err := queries.UpsertCompany(ctx, input.Company.Name)
		if err != nil {
			return nil, fmt.Errorf("upsert company: %w", err)
		}

		row, err := queries.UpsertVacancy(ctx, db.UpsertVacancyParams{
			Title:          input.Title,
			Description:    input.Description,
			CompanyId:      companyID,
			Salary:         floatToDB(input.Salary),
			SalaryFrom:     floatToDB(input.SalaryFrom),
			SalaryTo:       floatToDB(input.SalaryTo),
			SalaryCurrency: textToDB(input.Currency),
			SalaryGross:    boolToDB(input.SalaryGross),
			WorkFormat:     textToDB(input.WorkFormat),
			Experience:     textToDB(input.Experience),
			Employment:     textToDB(input.Employment),
			Link:           input.Link,
			City:           input.City,
		})
		if err != nil {
			return nil, fmt.Errorf("upsert vacancy: %w", err)
		}

		vacancy := vacancyFromUpsertRow(row)
		vacancy.Company = &entity.Company{ID: int64(companyID), Name: input.Company.Name}
		vacancies = append(vacancies, vacancy)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit vacancy batch transaction: %w", err)
	}

	return vacancies, nil
}

func (r *VacancyRepository) List(ctx context.Context, criteria repo.ListCriteria) ([]entity.Vacancy, int32, error) {
	query, args := buildVacancyListQuery(criteria)
	rows, err := r.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, 0, fmt.Errorf("list vacancies by filter: %w", err)
	}
	defer rows.Close()

	var total int32
	vacancies := make([]entity.Vacancy, 0)
	for rows.Next() {
		var vacancy db.Vacancy
		var company db.Company
		if err := rows.Scan(
			&vacancy.ID,
			&vacancy.Title,
			&vacancy.Description,
			&vacancy.CompanyId,
			&vacancy.Salary,
			&vacancy.SalaryFrom,
			&vacancy.SalaryTo,
			&vacancy.SalaryCurrency,
			&vacancy.SalaryGross,
			&vacancy.WorkFormat,
			&vacancy.Experience,
			&vacancy.Employment,
			&vacancy.Link,
			&vacancy.City,
			&vacancy.CreatedAt,
			&vacancy.UpdatedAt,
			&company.ID,
			&company.Name,
			&total,
		); err != nil {
			return nil, 0, fmt.Errorf("scan filtered vacancy: %w", err)
		}

		vacancies = append(vacancies, vacancyFromJoinRow(vacancy, company))
	}
	if err := rows.Err(); err != nil {
		return nil, 0, fmt.Errorf("iterate filtered vacancies: %w", err)
	}

	// An empty page has no window row carrying the total.
	if len(vacancies) == 0 && criteria.Offset > 0 {
		filters := args[:len(args)-2]
		if err := r.pool.QueryRow(ctx, "SELECT count(*) "+vacancyFilterSQL, filters...).Scan(&total); err != nil {
			return nil, 0, fmt.Errorf("count vacancies outside page: %w", err)
		}
	}
	return vacancies, total, nil
}
