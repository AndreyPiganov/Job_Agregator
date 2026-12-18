# Parser service

Go worker получения вакансий из API HH.ru и «Работа России» и передачи в
`vacancy_service` по unary gRPC. Отдельный `hh_html` читает публичные страницы HH
при наличии разрешения площадки на сбор. Habr/GetMatch не подключены. Источники выключены
по умолчанию: без `PARSER_SOURCES` worker сообщает idle и ждёт SIGINT/SIGTERM.

## Структура

```text
cmd/app/                  entrypoint, JSON stdout logging, process signals
config/                   проверяемая env config
internal/app/             composition root и последовательный цикл
internal/entity/          нормализованная вакансия
internal/usecase/          Source и VacancyWriter ports
internal/usecase/importer/ импорт страниц пакетами
internal/client/vacancy/  gRPC adapter и mapping
internal/source/hh/       поиск и детали HH API
internal/source/hhhtml/   разрешённый HTML-сбор HH, защитные паузы и JobPosting
internal/source/trudvsem/ открытый API «Работа России»
internal/source/httpjson/ bounded HTTP, rate limiting и retries
internal/source/mapping/  нормализация HTML и зарплаты
internal/proto/           generated из backend/contracts/vacancy/v1/vacancy.proto
```

Worker не имеет собственной БД, входного HTTP/gRPC сервера или health endpoint.
Логи показывают принятые Vacancy записи по источнику, пропуски, ошибки и лимит
страниц. Отдельных метрик прогресса и dashboard пока нет.

## Запуск

Для Compose задайте в корневом `.env` (токены не коммитьте):

```dotenv
PARSER_SOURCES=hh,trudvsem
PARSER_QUERY=Golang
PARSER_HTTP_USER_AGENT=JobAggregator/1.0 (your-real-contact@example.com)
# При необходимости: HH_ACCESS_TOKEN, HH_AREA, TRUDVSEM_REGION.
```

Замените контакт собственным. `PARSER_SOURCES=trudvsem` включает только «Работу
России». Сначала разверните обновлённый Vacancy: при старте он применяет additive
SQL upgrade. Gateway тоже нужно пересобрать с обновлёнными protobuf.

Из корня:

```bash
make parser-check
docker compose --profile parser up --build parser_service
```

Production использует только base + prod:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml --profile parser up --build -d parser_service
```

Локальный Go-процесс сам `.env` не читает; передайте переменные через IDE/shell:

```bash
PARSER_SOURCES=trudvsem PARSER_QUERY=Golang \
PARSER_HTTP_USER_AGENT='JobAggregator/1.0 (your-real-contact@example.com)' \
make parser-run
```

Vacancy должен быть запущен на `localhost:50051`. Один Dockerfile содержит
development/production. Production использует `USER app` (10001:10001),
read-only filesystem в Compose и stdout logs, без root entrypoint.
Профиль `parser` не включён в обычный запуск стека. Без `PARSER_SOURCES`
контейнер остаётся idle.

| Env | Default | Назначение |
| --- | --- | --- |
| `VACANCY_GRPC_URL` | `localhost:50051` | Compose: `vacancy_service:50051` |
| `PARSER_GRPC_TIMEOUT` | `10s` | deadline одного RPC |
| `PARSER_INTERVAL` | `30m` | задержка после завершения цикла |
| `PARSER_SOURCE_TIMEOUT` | `5m` | deadline всего обхода источника |
| `PARSER_BATCH_SIZE` | `100` | 1–1000 вакансий на RPC |
| `LOG_LEVEL` | `info` | debug/info/warn/error |
| `PARSER_SOURCES` | пусто | `hh`, `hh_html`, `trudvsem`; только один HH-адаптер, пусто для idle |
| `PARSER_QUERY` | пусто | текст поиска, иначе общий каталог |
| `PARSER_MAX_PAGES` | `3` | 1–20 страниц на источник за цикл |
| `PARSER_PAGE_SIZE` | `20` | 1–100 записей на страницу API; для HTML фиксировано 20 |
| `PARSER_HTTP_TIMEOUT` | `15s` | таймаут HTTP-запроса |
| `PARSER_REQUEST_DELAY` | `1s` | минимальная пауза между запросами источника |
| `PARSER_HTTP_USER_AGENT` | пусто | обязателен при включённых источниках, app name + контакт |
| `HH_ACCESS_TOKEN` | пусто | Bearer token для разрешённого доступа HH |
| `HH_HTML_REQUEST_DELAY` | `5s` | пауза HTML после завершения ответа; минимум 5s, также учитывается больший `PARSER_REQUEST_DELAY` |
| `HH_HTML_COOLDOWN` | `1h` | пауза после временных HTML-ошибок; минимум 15m, `Retry-After` может её продлить |
| `HH_HTML_MAX_VACANCIES` | `20` | 1–100 уникальных ID для загрузки деталей за цикл, включая пропущенные/исчезнувшие |
| `HH_AREA` | пусто | код территории HH |
| `TRUDVSEM_REGION` | пусто | код региона API «Работа России» |

## Получение данных

- HH: `https://api.hh.ru/vacancies` и `/vacancies/{id}`. Используется `page`,
  `per_page`, сортировка по публикации. Описание берётся из деталей, не snippet.
  Архивные и исчезнувшие (404/410) вакансии пропускаются. Права доступа определяет
  HH: при 401/403 источник завершает цикл с ошибкой. Обход CAPTCHA/блокировок и
  автоматическое получение/обновление OAuth-токена отсутствуют.
  [Документация HH](https://api.hh.ru/openapi/redoc).
- «Работа России»: `https://opendata.trudvsem.ru/api/v1/vacancies`, с optional
  `/region/{code}`. `offset` — номер страницы с нуля, `limit` — её размер.
  Проверяется HTTP status и поле `status` JSON. Контакты работодателя из ответа
  не импортируются. [Описание API](https://trudvsem.ru/opendata/api).
- Источники обрабатываются последовательно. Для API HTTP 429/5xx повторяются максимум
  дважды с backoff и `Retry-After`. При сроке ожидания больше 30 секунд запрос
  не повторяется в текущем цикле. Ответ ограничен 8 MiB, redirects отключены.
  Авторизационные ошибки не повторяются в рамках HTTP-запроса. Токены и полные
  ответы не логируются.
- Ограничение страниц означает частичный повторный обход поиска, а не полную
  синхронизацию. Следующий цикл начинает поиск заново. Нет checkpoint,
  distributed lock, удаления архивных строк и exactly-once. Несколько реплик
  требуют отдельной координации.

## HTML HH: только согласованный сбор

HTML не включается автоматически при ошибке API. Параметры для небольшого запуска:

```dotenv
PARSER_SOURCES=hh_html
PARSER_QUERY=Golang
PARSER_HTTP_USER_AGENT="JobAggregator/1.0 (your-real-contact@example.com)"
PARSER_MAX_PAGES=1
PARSER_HTTP_TIMEOUT=20s
HH_HTML_REQUEST_DELAY=5s
HH_HTML_MAX_VACANCIES=5
HH_HTML_COOLDOWN=1h
```

Контакт замените своим. Соблюдайте объём, назначение и лимиты разрешения HH;
[общие условия сайта](https://hh.ru/terms) ограничивают автоматизированный сбор.
Код не получает такое разрешение автоматически и не гарантирует отсутствие CAPTCHA.

- Запросы последовательные: поиск `/search/vacancy`, затем `/vacancy/{id}`.
  Берутся только ID из ссылок результатов; детали всегда загружаются с `hh.ru`,
  а не по произвольному URL страницы. Поиск использует `PARSER_QUERY` и `HH_AREA`.
- Пауза между запросами начинается после завершения предыдущего ответа.
  Один цикл ограничен `PARSER_MAX_PAGES`, `HH_HTML_MAX_VACANCIES` и общим deadline.
  Каждая нормализованная деталь сразу передаётся импортёру (gRPC-пакет из одной
  записи), чтобы последующая ошибка не теряла уже полученные записи.
- 401/403 и распознанная CAPTCHA/страница входа останавливают источник до
  ручного перезапуска **после устранения причины ограничения**. Другие источники
  продолжают работу. Автоматического решения CAPTCHA нет.
- 429/5xx, сетевые ошибки и неожиданная разметка завершают цикл и включают
  cooldown. Повторных запросов внутри цикла нет. `Retry-After` в секундах или
  HTTP-date может продлить паузу; некорректное значение останавливает источник.
- Пауза и остановка хранятся в памяти экземпляра. Перезапуск сбрасывает их;
  не используйте рестарты для обхода ограничений. Запускайте одну реплику.
- Ответ ограничен 8 MiB, redirects не выполняются. Cookies и API-токены не
  отправляются; маскировки браузера и ротации proxy/User-Agent нет.
- Поля берутся из публичного JSON-LD `JobPosting`, включая описание, компанию,
  `addressLocality` и явно месячную зарплату. Поддержаны object, array и `@graph`.
  Немесячная/неопределённая периодичность пропускается. Налоговый признак берётся
  только из явной подписи зарплаты; иначе остаётся неизвестным.
  Несколько мест работы не превращаются в выдуманный единый город.
- Если JobPosting отсутствует или структура поиска изменилась, источник
  сообщает ошибку, а не притворяется, что вакансий нет. Универсального DOM-fallback
  для произвольной разметки нет. Уже архивированные записи в нашей БД не удаляются.

Локальная диагностика живой разметки (нужны разрешение и сетевой доступ):

```bash
cd backend/parser_service
HH_HTML_LIVE_TEST=1 \
PARSER_HTTP_USER_AGENT='JobAggregator/1.0 (your-real-contact@example.com)' \
go test ./internal/source/hhhtml -run '^TestLiveHTML$' -v -count=1
```

Она читает одну страницу поиска и максимум одну деталь с паузой 5s, ничего не
пишет в БД и не выводит полный HTML. Обычный `make parser-check` пропускает
этот тест; остальные тесты используют синтетические HTTP-ответы.

Принятые пакеты не откатываются при последующей ошибке; повторный обход обновляет
Vacancy по стабильной ссылке. Прямые gRPC-записи не инвалидируют Gateway-кэш:
он может оставаться старым до TTL. Межсервисная инвалидация не добавлена.
Внутренний gRPC без TLS, как в проекте; не выставляйте его в публичную сеть.

## Mapping

Обязательны title, description, company_name и link. Отсутствующий город — пустая
строка. HH передаёт название своей территории; Trudvsem — полный адрес, поэтому
адаптер сохраняет его в описании, оставляя city пустым. Такие вакансии не попадут
в фильтр конкретного города до появления отдельной модели географии.

Зарплата: `salary_from`, `salary_to`, `currency`, nullable `salary_gross`.
Одна граница может отсутствовать; отсутствие обеих — зарплата не указана.
RUR и `«руб.»` нормализуются в RUB без пересчёта сумм. HH gross переносится как
есть, для Trudvsem налоговый признак неизвестен. Не-месячный `salary_range.mode`
HH пропускается: почасовую сумму нельзя выдавать за месячную. Legacy `salary`
— отдельная точная сумма, с диапазоном не смешивается.

HTML преобразуется в текст без script/style. Неизвестная валюта при указанной
сумме, перевёрнутый диапазон, отсутствующие обязательные поля и превышение
лимитов контракта приводят к пропуску с причиной в логах, а не к подстановке или
обрезке данных. Исходный ID/дата публикации отдельно не хранятся. Валютных и
налоговых пересчётов нет.

## Новый источник

Реализуйте `usecase.Source` в `internal/source/<source>` и зарегистрируйте в app.
`Fetch` синхронно вызывает `emit` для каждой страницы, возвращает его ошибки,
учитывает отмену context и не накапливает весь каталог в памяти. Способ доступа,
правила площадки, авторизация, pagination и mapping определяются в адаптере.
Тесты используют локальные HTTP fixtures, а не реальные площадки.

## Проверки

```bash
make proto-generate # из корня; единый buf.gen.yaml
make parser-check
cd backend/parser_service
go test -race ./...
```

Generated Go-клиент создаётся отдельно из единого контракта с import mapping,
без зависимости от `vacancy_service/internal` и без ручных копий proto.
