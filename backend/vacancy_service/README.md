# vacancy_service

Internal gRPC service for storing, reading, and searching vacancies. Public HTTP
requests are handled by `gateway_service`; this service does not expose an HTTP
transport.

The service uses `pgx` and generated `sqlc` code for PostgreSQL, Protovalidate
for gRPC request validation, and the standard `grpc.health.v1.Health` service
for readiness checks.

## gRPC API

The versioned contract is stored in `../contracts/vacancy/v1/vacancy.proto` and
exposes:

- `jobaggregator.vacancy.v1.VacancyService/GetVacancy`
- `jobaggregator.vacancy.v1.VacancyService/ListVacancies`
- `jobaggregator.vacancy.v1.VacancyService/CreateVacancy`
- `jobaggregator.vacancy.v1.VacancyService/BatchCreateVacancies`
- standard `grpc.health.v1.Health`

Example from the repository root:

```bash
grpcurl -plaintext \
  -import-path contracts \
  -proto vacancy/v1/vacancy.proto \
  -d '{"id": 1}' \
  localhost:50051 \
  jobaggregator.vacancy.v1.VacancyService/GetVacancy
```

Filter and sort vacancies:

```bash
grpcurl -plaintext \
  -import-path contracts \
  -proto vacancy/v1/vacancy.proto \
  -d '{
    "page": 1,
    "itemsPerPage": 20,
    "keyword": "Go",
    "cities": ["Moscow", "Kazan"],
    "searchFields": ["VACANCY_SEARCH_FIELD_TITLE", "VACANCY_SEARCH_FIELD_COMPANY_NAME"],
    "minSalary": 100000,
    "currency": "RUB",
    "sort": "VACANCY_SORT_SALARY_DESC",
    "period": "VACANCY_PERIOD_WEEK"
  }' \
  localhost:50051 \
  jobaggregator.vacancy.v1.VacancyService/ListVacancies
```

## Architecture

Structure follows [evrone/go-clean-template](https://github.com/evrone/go-clean-template)
and includes only the components needed by this gRPC service. Dependencies point inward:

```text
controller/grpc/v1 ──> usecase/contracts ──> entity
                            ^
                            │ implements Vacancy
                      usecase/vacancy ──> repo/contracts ──> entity
                                              ^
                                              │ implements VacancyRepository
                                        repo/persistent
```

- `cmd/app`: loads configuration, initializes logging, and handles process signals.
- `config`: environment configuration.
- `internal/entity`: transport- and database-independent entities, use-case input/output types, and errors.
- `internal/usecase/contracts.go`: inbound interfaces consumed by controllers.
- `internal/usecase/vacancy`: related vacancy scenarios in one `UseCase`, independent of gRPC and SQL.
- `internal/repo/contracts.go`: persistence interfaces and query criteria.
- `internal/repo/persistent`: PostgreSQL adapter, mapping, and transactions; `db` contains schema, SQL, and generated `sqlc` code.
- `internal/controller/grpc`: route registration, Protovalidate, interceptors, and error mapping; `v1` contains handlers and protobuf mappers.
- `internal/app`: composition root wiring concrete dependencies and coordinating startup/shutdown.
- `pkg/grpcserver`, `pkg/postgres`, `pkg/logger`: infrastructure helpers with no imports from `internal`.
- `internal/proto/vacancy/v1`: generated private Go protobuf types.
- `cmd/healthcheck`: container probe for the standard gRPC health service.

Startup applies embedded idempotent `schema.sql`; this is not a
versioned migration system. Shutdown marks health as `NOT_SERVING`, drains RPCs,
and forces the server to stop if the shutdown timeout expires.

## Run

Salary is optional. Legacy `salary` is an exact amount; new imports use
`salary_from`, `salary_to`, `currency` and optional `salary_gross`. At least one
bound is required for a range, with an explicit currency. Empty city means the
source did not provide a city. Startup SQL adds nullable salary columns and
drops the legacy amount's NOT NULL constraint idempotently. Existing salaries
keep their unknown currency. Back up production data before deployment; deploy
the updated Vacancy before enabling new Parser imports or Gateway fields.

Salary filtering uses interval overlap; sorting uses the first known value in
`salary_from`, `salary_to`, `salary`, with unknowns last. Comparisons without
currency apply only to currency-unknown legacy rows. There is no conversion
between currencies or gross/net amounts.

```bash
DATABASE_URL='postgresql://root:example@localhost:5425/job?schema=public' \
GRPC_PORT=50051 \
go run ./cmd/app
```

Optional environment variables:

- `GRPC_PORT` defaults to `50051`.
- `LOG_LEVEL` defaults to `info`.
- `LOG_DIR` defaults to `var/log`.

Docker Compose uses `/usr/local/bin/vacancy-healthcheck`, which calls
`grpc.health.v1.Health/Check` for the Vacancy service.

## Checks

```bash
go test ./...
go vet ./...
go build ./...
```

The PostgreSQL upgrade/upsert test is opt-in and creates/drops its own private
schema. Use a disposable database:

```bash
VACANCY_TEST_DATABASE_URL=postgresql://... go test ./internal/repo/persistent -run TestPostgresSalaryUpgradeAndImport -v
```

Regenerate `sqlc` code after changing SQL:

```bash
make sqlc-vet
make sqlc-generate
```

Regenerate protobuf code after changing the contract:

```bash
make proto-tools
make proto-generate
```
