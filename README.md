# Job Aggregator

Job Aggregator объединяет каталог вакансий, резюме и отклики в панели Next.js.
Nginx направляет запросы панели в `web_app`, а запросы `/api/v1` — в
`gateway_service`. Внутренние сервисы используют unary gRPC. Для фоновых задач
парсинга HH выделена отдельная очередь Redis.

**Архитектура в Miro** · [00 — полная карта взаимодействий](https://miro.com/app/board/uXjVE_snyIQ=/?moveToWidget=3458764694272401707&cot=14) ·
[Все схемы на доске](https://miro.com/app/board/uXjVE_snyIQ=/)

| Система сегодня | [Проект переписки](#проект-переписки) |
| --- | --- |
| [01 · Карта сервисов](https://miro.com/app/board/uXjVE_snyIQ=/?moveToWidget=3458764694272303693&cot=14) | [05 · Синхронизация через Kafka](https://miro.com/app/board/uXjVE_snyIQ=/?moveToWidget=3458764694272401061&cot=14) |
| [02 · Запросы сайта](https://miro.com/app/board/uXjVE_snyIQ=/?moveToWidget=3458764694272303815&cot=14) | [06 · Отправка ответа](https://miro.com/app/board/uXjVE_snyIQ=/?moveToWidget=3458764694272401090&cot=14) |
| [03 · Данные и связи](https://miro.com/app/board/uXjVE_snyIQ=/?moveToWidget=3458764694272303910&cot=14) | [07 · Доставка и восстановление](https://miro.com/app/board/uXjVE_snyIQ=/?moveToWidget=3458764694272401170&cot=14) |
| [04 · Импорт вакансий](https://miro.com/app/board/uXjVE_snyIQ=/?moveToWidget=3458764694272401002&cot=14) | |

На общей карте будущие ветки помечены словом «проект». Схема 03 также
показывает планируемые таблицы переписки. Для открытия доски нужен доступ в Miro.

## Текущее состояние

- Регистрация и вход по email или телефону. Gateway проверяет access JWT
  (RS256) локально через Passport JWT. Auth хранит refresh-сессии в Redis, обновляет и отзывает их.
- Профиль соискателя, контакты, образование и опыт работы. Для резюме
  доступны создание, редактирование, публикация и удаление.
- Создание, пакетная загрузка, просмотр и фильтрация вакансий.
- Кэш вакансий, профилей и резюме в Gateway.
- Swagger, Postman-коллекции и HTTP smoke-тест.
- Prisma-миграции, справочники `user_service` и Docker Compose для разработки
  и production.

В панели можно просматривать карточки вакансий, сохранять их, готовить отклики
и отслеживать очередь отправки. Вкладка «Переписка» позволяет скопировать
готовый ответ и перейти к диалогам на hh.ru.

[Парсер](#parser-worker) поддерживает HH и Хабр Карьеру. Для запуска через
Compose включите профиль `parser` и выберите источники в `PARSER_SOURCES`.

### Ограничения текущей версии

- Подтверждение email и телефона, а также SMTP пока не реализованы.
  Таблица `auth.email_codes` существует, но при регистрации не используется.
  Вход в Job Aggregator через OAuth пока недоступен. Привязка
  Telegram для уведомлений описана [отдельно](#telegram-в-настройках-аккаунта).
- Адаптер GetMatch для `parser_service` пока отсутствует.
- Схема `vacancy_service` применяется при старте без отдельной системы миграций.
- Обмен сообщениями внутри панели [пока проектируется](#проект-переписки).

## Сервисы и ответственность

| Компонент | Ответственность | Интерфейс в Compose |
| --- | --- | --- |
| `nginx` | Входная точка сайта и API | HTTP :80 |
| `web_app` | Панель Next.js и серверные запросы к Gateway | HTTP :3100 |
| `gateway_service` | HTTP API, Swagger, JWT, кэш, постановка задач парсинга и проверка владельца | HTTP :3000 |
| `auth_service` | Учётные записи, доступ, токены и refresh-сессии | gRPC :5005 |
| `user_service` | Профиль, резюме, настройки, привязки площадок, отклики и задания отправки | gRPC :5000 |
| `vacancy_service` | Компании, каталог вакансий, поиск и пакетная запись | gRPC :50051 |
| `parser_service` | Расписание и импорт публичных вакансий HH и Хабр Карьеры | Профиль `parser`, без входного API |
| `hh_browser_service` | Браузерные операции HH и резерв для публичных страниц | Внутренний HTTP :3080, профиль `hh-browser` |
| `postgres` | Схемы `auth`, `user` и `public` | PostgreSQL :5432 |
| `redis` | Кэш Gateway в DB 0 и сессии Auth в DB 1 | Redis :6379 |
| `parser_queue` | Отдельный Redis для заданий HH, курсоров, версий карточек и пауз | Redis :6379, профиль `parser` |

```mermaid
flowchart LR
    Client[Браузер] --> Nginx
    Nginx -->|панель| Web[web_app]
    Web -->|HTTP| Gateway[gateway_service]
    Nginx -->|/api/v1| Gateway
    Gateway -->|gRPC| Auth[auth_service]
    Gateway -->|gRPC| User[user_service]
    Gateway -->|ListVacancies| Vacancy[vacancy_service]
    Gateway -->|ручной запуск HH| Queue[(parser_queue)]
    Queue -->|задания HH| Parser[parser_service]
    Timer[Расписание] --> Parser
    Parser -->|публичные страницы| Sources[HH и Хабр Карьера]
    Parser -->|резерв HH| Browser[hh_browser_service]
    Parser -->|BatchCreateVacancies| Vacancy
    User -->|операции HH| Browser
    Gateway -->|кэш| Redis[(redis)]
    Auth -->|сессии| Redis
    Auth -->|CreateUser| User
    Auth --> AuthDB[(PostgreSQL auth)]
    User --> UserDB[(PostgreSQL user)]
    Vacancy --> VacancyDB[(PostgreSQL public)]
```

**Каталог и отклики.** `ListVacancies` читает общий каталог. Когда пользователь
сохраняет вакансию или готовит отклик, Gateway вызывает методы `user_service`
из [applications.proto](backend/contracts/user/v1/applications.proto).
`SaveVacancy`, `DraftVacancy` и `ReviewVacancy` работают с записью пользователя.
`QueueVacancy` ставит задание на отправку. Статус задания и черновик принадлежат
пользователю и не меняют общую вакансию.

### Регистрация

Регистрация требует пароль, имя, фамилию и ровно один идентификатор: email либо
телефон в E.164. `auth_service` создаёт `PENDING` identity, синхронно и
идемпотентно вызывает `user_service/CreateUser`, после чего активирует identity
и создаёт refresh-сессию в Redis. `CreateUser` сразу создаёт минимальный профиль
и начальный контакт.

Это межсервисный flow без распределённой транзакции: `PENDING` и идемпотентный
повтор закрывают незавершённую регистрацию.

### Проверка access JWT

Gateway проверяет подпись, срок, issuer, audience и payload access-токена
локально через `passport-jwt`. Поэтому обычный защищённый HTTP-запрос не делает
дополнительный вызов в `auth_service`. Внутренний RPC `ValidateAccessToken`
остаётся для операций, которым в будущем потребуется актуальная проверка
сессии, статуса identity или ролей.

## Проект переписки

**Статус — проектирование.** Ниже приведены предлагаемые имена событий и RPC.
В текущем стеке отсутствуют `messaging_service`, Kafka, transactional outbox
и WebSocket для чатов. Первый сценарий — диалоги HH после привязки аккаунта.

| Сценарий | Как будет работать |
| --- | --- |
| 05 · Синхронизация | `user_service` записывает изменение привязки и событие в одной транзакции. Из outbox событие `platform.connected` попадает в Kafka. `messaging_service` загружает историю по страницам, сохраняет курсор и публикует `messaging.sync.completed`. |
| 06 · Ответ | Gateway вызывает `SendMessage` по gRPC. Сервис проверяет владельца диалога и активность привязки, сохраняет `pending` и задание. Воркер отправляет сообщение через адаптер площадки. |
| 07 · Доставка | Gateway получает события из Kafka и через WebSocket обновляет только вкладки владельца. После обрыва клиент запрашивает изменения по последнему курсору через HTTP и объединяет их по ID. |

`messaging_service` будет хранить диалоги, сообщения, вложения и состояние
синхронизации отдельно для каждого пользователя и аккаунта площадки.
После первичной загрузки сервис периодически запрашивает изменения и сверяет
историю. Только новые входящие сообщения порождают `messaging.message.received`.
При `platform.disconnected` сервис останавливает задания аккаунта, при
`platform.session.expired` приостанавливает их до восстановления доступа.

**Повторная отправка.** В рамках одного диалога повтор с тем же `client_message_id`
возвращает сохранённый статус. Подтверждение и явный отказ дают события
`messaging.message.sent` и `messaging.message.failed` соответственно. При
тайм-ауте сервис сохраняет `unknown`, публикует `messaging.conversation.updated`
и сверяет историю до повторной отправки. Так можно избежать дублирования
ответа, который площадка приняла до разрыва связи.

Уведомления о сообщениях в Telegram, черновики ИИ по согласию пользователя,
календарь собеседований и аналитика — возможные потребители событий в будущем.

## Архитектура кода

NestJS-сервисы организованы по бизнес-модулям. Внутри модуля контроллер является
transport-адаптером, сервис содержит сценарии использования, repository работает
с Prisma, а mapper преобразует транспортные и persistence-модели. Общие фильтры,
gRPC proxy, ошибки и инфраструктура находятся в `src/common`.

`vacancy_service` использует структуру на основе
[evrone/go-clean-template](https://github.com/evrone/go-clean-template/blob/master/README_RU.md),
адаптированную под внутренний gRPC API:

```text
cmd/app/                            точка входа
config/                             конфигурация окружения
internal/app/                       composition root и lifecycle
internal/entity/                    сущности, входные/выходные типы и ошибки
internal/usecase/contracts.go        интерфейс сценариев Vacancy
internal/usecase/vacancy/            реализация сценариев
internal/repo/contracts.go           порт VacancyRepository
internal/repo/persistent/            PostgreSQL/pgx/sqlc adapter
internal/controller/grpc/            router, interceptors и gRPC errors
internal/controller/grpc/v1/         handlers и protobuf mappers
pkg/                                grpcserver, postgres, logger
cmd/healthcheck/                     container healthcheck
```

Controller зависит от интерфейса use case, а реализация use case — от
repository port и entity. PostgreSQL adapter реализует этот port; конкретные
зависимости связываются в `internal/app`. Пакеты `pkg` не зависят от бизнес-кода.
Связанные сценарии вакансий остаются вместе в `internal/usecase/vacancy/usecase.go`.
Generated protobuf остаётся в `internal/proto`, sqlc — в
`internal/repo/persistent/db`. Embedded `schema.sql` по-прежнему применяется
идемпотентно при запуске; это не система версионированных миграций.

## Структура репозитория

```text
.
├── backend/
│   ├── gateway_service/        HTTP API и Swagger
│   ├── auth_service/           учётные записи и сессии
│   ├── user_service/           профили, резюме и очередь откликов
│   ├── vacancy_service/        каталог вакансий
│   ├── parser_service/         импорт вакансий
│   ├── hh_browser_service/     подключение HH и отправка откликов
│   ├── contracts/              protobuf-контракты
│   └── postman/                коллекции и smoke-тесты API
├── frontend/                  панель Next.js
├── inf/
│   ├── nginx/                  reverse proxy
│   └── redis/                  образ и конфигурация Redis
├── docker-compose*.yml         запуск development и production
├── .env.example                пример настроек
├── Makefile                    команды запуска, тестов и генерации
└── AGENTS.md                   архитектурные правила
```

Запускайте Compose и Make из корня репозитория.

### Parser worker

`parser_service` получает публичные вакансии и передаёт их пакетами по gRPC
через `BatchCreateVacancies`. Сервис `vacancy_service` обновляет каталог по
уникальной ссылке. В режиме с очередью парсер подтверждает обработанный пакет
HH после записи. При сбое между записью и подтверждением возможен повторный
upsert. Для проверки и локального запуска есть `make parser-check` и `make parser-run`.

При пустом `PARSER_SOURCES` запущенный worker ждёт остановки. Выберите не более
одного режима HH. Любой из них можно сочетать с `habr` через запятую.

| Источник | Получение вакансий | Расписание |
| --- | --- | --- |
| `hh_hybrid` | Публичный HTML через Go, Playwright при неподдерживаемой разметке | Очередь HH, ручные задачи и `HH_PARSING_HOURLY` |
| `hh_browser` | Публичные страницы через Playwright | Та же очередь HH |
| `habr` | Публичные страницы Хабр Карьеры и JobPosting | Отдельный цикл при старте и раз в час |
| `hh` | API HH | `PARSER_INTERVAL` после завершения цикла |
| `hh_html` | Отдельный HTML-адаптер с лимитом `HH_HTML_MAX_VACANCIES` | `PARSER_INTERVAL` после завершения цикла |

Для `hh` и `hh_html` задайте `PARSER_HTTP_USER_AGENT` с названием приложения и
контактом. Для режимов с очередью нужны профили `parser` и `hh-browser`.
[Пример почасового запуска](#почасовой-сбор-открытых-вакансий-hh-и-хабр-карьеры)
приведён ниже. Параметры, лимиты и диагностика собраны в
[инструкции парсера](backend/parser_service/README.md).

## Быстрый запуск

Требуются Docker Engine или Docker Desktop с Compose v2. GNU Make удобен, но не
обязателен.

Создайте локальный env-файл:

```bash
cp .env.example .env
```

Затем запустите весь development stack:

```bash
make dev
```

Для запуска в фоне:

```bash
make up-build
make ps
make health
```

Адреса development-окружения:

- панель через Nginx — `http://localhost/`, API — `http://localhost/api/v1`;
- Swagger: `http://localhost/api-docs`;
- Gateway напрямую: `http://localhost:3000`;
- PostgreSQL: `localhost:5425`;
- Redis: `localhost:6379`;
- внутренние gRPC-порты на host: Vacancy `50051`, Auth `5005`, User `5000`.

В production наружу публикуется только Nginx.

### Dockerfile и выбор среды

У каждого реализованного микросервиса один многостадийный `Dockerfile`.
Compose выбирает стадию сборки через `build.target`:

- `docker-compose.yml` содержит общие настройки сервисов;
- `docker-compose.override.yml` автоматически добавляет `development`: исходники,
  локальные порты и запуск NestJS в watch-режиме или Go через `go run`;
- `docker-compose.prod.yml` добавляет `production`: обязательные secrets,
  защитные настройки и собранные runtime-образы без devDependencies у NestJS
  и без Go toolchain у Vacancy.

Общие шаги установки зависимостей и копирования исходников находятся в стадии
`base`; стадия `builder` компилирует приложение для production.
`NODE_ENV` задаёт режим Node.js во время выполнения, а `build.target` выбирает
состав образа во время сборки.

Обычная команда Compose автоматически объединяет базу с dev override. Для
production файлы указываются явно, поэтому dev-настройки туда не попадают:

```bash
docker compose up --build
docker compose -f docker-compose.yml -f docker-compose.prod.yml up --build -d
```

Эквивалентные команды Make: `make dev` и `make prod-build`.
При прямом `docker build` без `--target` собирается последняя стадия — `production`.

## Публичный HTTP API

Swagger по адресу `/api-docs` является подробным источником DTO и enum-значений.

### Системные и auth-маршруты

| Метод | Маршрут | Авторизация | Назначение |
| --- | --- | --- | --- |
| `GET` | `/health` | нет | health Gateway |
| `POST` | `/api/v1/auth/register` | нет | регистрация |
| `POST` | `/api/v1/auth/login` | нет | вход |
| `POST` | `/api/v1/auth/refresh` | нет | rotation refresh-токена |
| `POST` | `/api/v1/auth/logout` | нет | отзыв refresh-сессии |
| `GET` | `/api/v1/auth/me` | Bearer access JWT | текущий principal из access JWT |

Регистрация по email:

```bash
curl -X POST http://localhost/api/v1/auth/register \
  -H 'Content-Type: application/json' \
  -d '{
    "email": "ivan@example.com",
    "password": "strong-password-123",
    "first_name": "Иван",
    "last_name": "Петров"
  }'
```

Для регистрации по телефону передайте `phone_number` вместо `email`:

```json
{
  "phone_number": "+79991234567",
  "password": "strong-password-123",
  "first_name": "Иван",
  "last_name": "Петров"
}
```

Login использует единое поле `identifier`:

```json
{
  "identifier": "ivan@example.com",
  "password": "strong-password-123"
}
```

### Vacancy-маршруты

| Метод | Маршрут | Назначение |
| --- | --- | --- |
| `GET` | `/api/v1/vacancies` | список и фильтрация |
| `GET` | `/api/v1/vacancies/filter` | совместимый alias списка с фильтрами |
| `GET` | `/api/v1/vacancies/:id` | вакансия по ID |
| `POST` | `/api/v1/vacancies` | создать или обновить по уникальной ссылке |
| `POST` | `/api/v1/vacancies/batch` | пакетный upsert до 1000 вакансий |

Маршруты каталога выше доступны без JWT, включая запись.

Ручной поиск HH требует Bearer access JWT и запущенного обработчика очереди
`hh_hybrid` или `hh_browser`. Привязывать аккаунт HH для публичного поиска не нужно.

| Метод | Маршрут | Назначение |
| --- | --- | --- |
| `POST` | `/api/v1/vacancies/parse` | Поиск за последние сутки. В теле можно передать `query` и строковый ID региона `area` |
| `GET` | `/api/v1/vacancies/parse` | Список задач текущего пользователя |
| `GET` | `/api/v1/vacancies/parse/:taskId` | Статус своей задачи |

Статус `completed` означает завершение поиска. Загрузка описаний и запись
в каталог могут ещё идти. Поле `pendingDetails` относится ко всей очереди HH.

Пример создания:

`salary` — совместимая точная сумма, которую теперь можно не передавать.
Для диапазона используйте `salary_from`, `salary_to`, `currency` (например,
`RUB`) и при наличии `salary_gross`. Хотя бы одна граница обязательна для
диапазона; верхняя не меньше нижней. Точная сумма и диапазон вместе не
принимаются. Неизвестная зарплата не превращается в ноль, пустой `city`
означает неизвестный город. Старым зарплатам в БД валюта не назначается.

Новая форма: `"salary_from": 180000, "salary_to": 250000, "currency": "RUB",
"salary_gross": false` вместо `salary`.

```bash
curl -X POST http://localhost/api/v1/vacancies \
  -H 'Content-Type: application/json' \
  -d '{
    "title": "Go developer",
    "description": "Разработка backend-сервисов",
    "salary": 180000,
    "link": "https://example.com/vacancies/42",
    "city": "Moscow",
    "company_name": "Example"
  }'
```

Batch endpoint принимает только JSON-массив, а не объект `{ "vacancies": [] }`:

```json
[
  {
    "title": "Go developer",
    "description": "Backend",
    "salary": 180000,
    "link": "https://example.com/vacancies/42",
    "city": "Moscow",
    "company_name": "Example"
  }
]
```

Параметры списка:

| Параметр | Значение |
| --- | --- |
| `page` | страница от 1, по умолчанию 1 |
| `items_per_page` | от 1 до 100, по умолчанию 10 |
| `q` | поисковая строка до 200 символов |
| `search_field` | `title`, `description`, `company_name`; можно повторять или разделять запятыми |
| `city` | можно повторять или разделять запятыми |
| `min_salary`, `max_salary` | неотрицательные числа |
| `currency` | код валюты, например `RUB`; задавайте для сравнения зарплат импортированных вакансий |
| `sort` | `date_desc`, `date_asc`, `salary_desc`, `salary_asc` |
| `period` | `day`, `3_days`, `week` |

Зарплатный фильтр проверяет пересечение диапазонов, незаданные границы открыты.
Для сортировки используется нижняя граница, затем верхняя/точная сумма, если
нижней нет; неизвестные значения идут последними. Числовое сравнение без
`currency` ограничено legacy записями с неизвестной валютой. Для импортированных
зарплат задавайте валюту явно. Валютные и gross/net пересчёты не выполняются.

Пример:

```text
GET /api/v1/vacancies?q=Go&search_field=title&city=Moscow&min_salary=100000&sort=salary_desc&period=week&page=1&items_per_page=20
```

### User/profile/resume-маршруты

Все маршруты ниже требуют `Authorization: Bearer <access_token>`.

| Метод | Маршрут | Назначение |
| --- | --- | --- |
| `GET` | `/api/v1/users/me/profile` | профиль текущего пользователя |
| `PUT` | `/api/v1/users/me/profile` | полная запись профиля, контактов, языков и гражданств |
| `POST` | `/api/v1/users/me/educations` | добавить образование |
| `PUT` | `/api/v1/users/me/educations/:educationId` | заменить образование |
| `DELETE` | `/api/v1/users/me/educations/:educationId` | удалить образование |
| `POST` | `/api/v1/users/me/work-experiences` | добавить опыт |
| `PUT` | `/api/v1/users/me/work-experiences/:workExperienceId` | заменить опыт |
| `DELETE` | `/api/v1/users/me/work-experiences/:workExperienceId` | удалить опыт |
| `POST` | `/api/v1/users/me/resumes` | создать резюме |
| `GET` | `/api/v1/users/me/resumes` | список своих резюме |
| `GET` | `/api/v1/users/me/resumes/:resumeId` | получить своё резюме |
| `PUT` | `/api/v1/users/me/resumes/:resumeId` | заменить резюме |
| `PATCH` | `/api/v1/users/me/resumes/:resumeId/text` | изменить название и описание, опционально заменить `details` |
| `PATCH` | `/api/v1/users/me/resumes/:resumeId/status` | изменить статус публикации |
| `DELETE` | `/api/v1/users/me/resumes/:resumeId` | удалить резюме |

### Applications-маршруты

Все маршруты требуют `Authorization: Bearer <access_token>`.

| Метод | Маршрут | Назначение |
| --- | --- | --- |
| `GET` | `/api/v1/users/me/applications` | настройки, вакансии и статус подключений |
| `PUT` | `/api/v1/users/me/applications/settings` | настройки фильтров и режима |
| `PUT` | `/api/v1/users/me/applications/notifications` | настройки Telegram-уведомлений |
| `PUT` | `/api/v1/users/me/applications/resume` | выбрать резюме для анализа |
| `POST` | `/api/v1/users/me/applications/vacancies` | сохранить вакансию по ссылке HH |
| `POST` | `/api/v1/users/me/applications/vacancies/:id/draft` | анализ и черновик письма |
| `PUT` | `/api/v1/users/me/applications/vacancies/:id/letter` | сохранить письмо |
| `POST` | `/api/v1/users/me/applications/vacancies/:id/submit` | подтвердить отправку |
| `POST` | `/api/v1/users/me/applications/connections/:provider` | сгенерировать код привязки |
| `DELETE` | `/api/v1/users/me/applications/connections/:provider` | отключить интеграцию |
| `POST` | `/api/v1/users/me/applications/resync-hh` | обновить свои карточки HH по сохранённой сессии |
| `POST` | `/api/v1/users/me/applications/hh/connect/start` | начать привязку HH (email/телефон) |
| `POST` | `/api/v1/users/me/applications/hh/connect/verify` | подтверждение кода из HH |

HTTP DTO используют `snake_case`. Конкретные значения protobuf enum удобнее
смотреть в Swagger или в `backend/contracts/user/v1/user.proto`.

## Конфигурация

Полный список и development-значения находятся в `.env.example`. Основные
группы переменных:

- PostgreSQL: `POSTGRES_*`, `DATABASE_URL`, `AUTH_DATABASE_URL`, `USER_DATABASE_URL`;
- Redis: `REDIS_*`, `AUTH_SESSION_NAMESPACE`, `CACHE_*`;
- gRPC: `VACANCY_GRPC_*`, `AUTH_GRPC_*`, `USER_GRPC_*`;
- JWT: `JWT_ACCESS_PRIVATE_KEY_BASE64`, `JWT_ACCESS_PUBLIC_KEY_BASE64`,
  `JWT_REFRESH_SECRET`, TTL, issuer и audience;
- импорт вакансий — `PARSER_SOURCES`, `PARSER_HH_*`, `PARSER_HABR_*`, `HH_PARSING_HOURLY`, `HH_BROWSER_TOKEN`
- HTTP/logging: `NGINX_PORT`, `GATEWAY_PORT`, `LOG_LEVEL`, `LOG_DIR`.

Development использует встроенную тестовую RSA-пару, если ключи не переданы.
Production Compose требует собственные согласованные PKCS#8 private и SPKI public
RSA-ключи в base64, отдельный refresh secret и явные database URLs.

## Команды разработки

```bash
make help              # список основных команд
make config            # проверить development Compose
make dev               # build и запуск с логами
make up-build           # build и запуск в фоне
make down               # удалить контейнеры, сохранить PostgreSQL volume
make down-volumes       # удалить контейнеры и данные PostgreSQL
make logs               # логи всех контейнеров
make health             # Redis, Gateway, Nginx и Vacancy healthchecks
```

Проверки исходников:

```bash
make test               # тесты всех реализованных сервисов
make check              # format check, lint/test/build по сервисам
make vacancy-check
make parser-check
make gateway-check
make auth-check
make user-check
```

## Контракты и генерация

Исходниками являются только файлы в `backend/contracts/*/v1/*.proto`. Сгенерированные
файлы в `src/generated`, `vacancy_service/internal/proto` и
`parser_service/internal/proto` вручную не изменяются.

```bash
make proto-tools
make proto-generate
```

После изменения SQL vacancy-сервиса:

```bash
make sqlc-install
make sqlc-vet
make sqlc-generate
```

## База данных и миграции

- `auth_service` и `user_service` используют Prisma migrations;
- development/production контейнеры выполняют `prisma migrate deploy` перед запуском;
- Prisma-модели используют camelCase в TypeScript и `@map`/`@@map` для
  snake_case имён PostgreSQL;
- `vacancy_service` пока выполняет встроенный идемпотентный `schema.sql` при
  старте; сложные изменения этой схемы требуют будущего migration tool.

Не изменяйте уже применённые Prisma-миграции. Для изменения схемы создавайте
новую миграцию и проверяйте `prisma validate`, генерацию клиента и сборку.

## Postman и smoke-тест

- инструкция: `backend/postman/README.md`;
- основная коллекция: `backend/postman/job-aggregator.postman_collection.json`;
- environments: `backend/postman/environments`;
- Flow blueprint: `backend/postman/flows`.

Автоматический smoke-тест:

```bash
node scripts/http-smoke.mjs
```

Настройка нагрузки:

```bash
BASE_URL=http://127.0.0.1:3000 \
BENCHMARK_REQUESTS=100 \
BENCHMARK_CONCURRENCY=10 \
node scripts/http-smoke.mjs
```

## Production

Перед запуском заполните обязательные production secrets и URLs в `.env`.

Vacancy запускается сразу от пользователя `app` с фиксированными UID/GID
`10001:10001`. Каталог файловых логов подключается с хоста, поэтому на Linux
подготовьте его из корня проекта до первого production-запуска:

```bash
sudo install -d -o 10001 -g 10001 -m 0750 ./var/log/vacancy_service
```

Если каталог уже содержит логи от предыдущего запуска, назначьте владельца
также существующим файлам:

```bash
sudo chown -R 10001:10001 ./var/log/vacancy_service
```

Эта подготовка выполняется на хосте Docker. Для bind mounts с Windows/WSL
учитывайте права файловой системы хоста: Linux `chown` может не менять их так же,
как на обычной Linux-файловой системе. Пользователь контейнера должен иметь
доступ на запись. Контейнер больше не меняет владельца каталога при старте.

После подготовки окружения:

```bash
make prod-config
make prod-build
make prod-ps
```

Прикладные production-контейнеры, Redis и Nginx запускаются с read-only
filesystem, tmpfs для временных файлов, `no-new-privileges` и ограниченной
ротацией Docker-логов. PostgreSQL использует постоянный volume. Для публичного
окружения поверх текущего Nginx необходимо настроить TLS/HTTPS.
## Панель откликов HH

Панель Next.js открывается по корневому адресу Nginx (локально `http://localhost`).
Старый HTTP API остаётся под `/api/v1`, Swagger под `/api-docs`.
Панель использует JWT Gateway с httpOnly cookies. Политики, подключения,
очередь и история принадлежат `user_service` и хранятся в PostgreSQL.
Worker работает в `user_service`, отдельный n8n для этого сценария не нужен.

В разделе «Вакансии» общая лента получает записи каталога через
`GET /api/vacancies` панели. Этот маршрут читает `GET /api/v1/vacancies`
в Gateway. Поддерживаются q, page, city, search_field (повторяемое поле),
period, min_salary, max_salary, currency и sort. Размер страницы в панели
задаётся через items_per_page (12, 24 или 48). В page_info.total возвращается
число совпадений. Дополнительные параметры применяются до пагинации.

- source выбирает площадку по домену ссылки (hh, habr, geekjob).
- with_salary=true оставляет вакансии с указанной суммой в любой валюте.
- exclude исключает фразы через запятую из названия, компании и описания.
- work_format (remote, hybrid, office), experience (none, 1_3, 3_6, 6_plus)
  и employment (full, part, project, intern) ищут типичные формулировки в
  названии и описании. Вакансии без явных признаков могут не попасть в выдачу.

При фильтрации и сортировке
по зарплате валюта по умолчанию RUB. В «Под резюме» видны
добавленные вакансии с уже рассчитанным мэтчем, в «Моих вакансиях» —
все карточки из рабочего списка пользователя.

После входа «Сегодня» показывает сводку рабочего списка. В разделе «Рынок»
используется выборка до 24 последних вакансий с указанной зарплатой в рублях.
Календарь собеседований хранит встречи в текущем браузере отдельно для каждого
аккаунта. Синхронизации с внешними календарями нет. Тема при первом входе
совпадает с системной, ручной выбор сохраняется в браузере.

«Отклики» содержит черновики, очередь, отправленные и карточки для ручной
проверки. «Переписка» открывает диалоги на hh.ru. Подключение HeadHunter
и правила откликов находятся в «Площадках», подключение Telegram для
уведомлений — в «Настройках».

В «Резюме» можно вставить текст вручную или импортировать PDF с текстовым
слоем, DOCX или TXT в UTF-8. Браузер извлекает текст из файла локально.
После подтверждения на сервер отправляются название и заполненные поля резюме. Сам файл остаётся в браузере.
Выбранное резюме используется для анализа. Резюме hh.ru для самой отправки
выбирается отдельно в правилах откликов.

В разделе «Резюме» нажмите «Обновить с HH». Синхронизация запрашивает
«Мои резюме» подключённого аккаунта, обновляет названия, ссылки и доступные
счётчики. Со страницы каждого резюме парсер извлекает опыт работы, навыки,
раздел «О себе» и образование. User Service разбирает их и сохраняет компании,
должности с датами и навыки отдельно для каждого резюме. Неполная загрузка без
распознанного опыта не заменяет ранее сохранённую историю.
При создании и редактировании передавайте «О себе» в `about`, а остальные
разделы в `details`. В рабочей области HH поле `description` содержит «О себе».
Пример содержимого `details`

```json
{"companies":[{"name":"Компания","roles":[{"position":"QA","start":"2024-01","end":"2024-09","description":"Проверка API"}]}],"skills":["SQL","REST API"],"education":"Вуз"}
```

У текущей должности пропустите `end`. Стаж считается в календарных месяцах
включительно, пересечения учитываются один раз. В PATCH пропуск `details`
сохраняет историю, передача пустых массивов удаляет соответствующие записи.
Связи со справочниками профиля остаются отдельными. После миграции БД и
сборки user_service выполните в этом сервисе `node dist/modules/resume/backfill-resumes.js`
для предварительной проверки. Для переноса выполните ту же команду с `--apply`.
Уже обработанные записи пропускаются. Нераспознанный текст остаётся доступен.

Повторное обновление не меняет локальные копии.
Карточки HH приходят в `workspace.resumes`, ручные резюме и копии загружаются
через `GET /api/v1/users/me/resumes`. При отключении аккаунта или исчезновении
карточки её сохранённая запись остаётся в БД и скрывается из текущего списка.
Если пропало выбранное резюме, отправка переходит в режим черновиков.
Ошибки при получении списка не очищают данные. Внутренний маршрут
`POST /resumes` в `hh_browser_service` принимает до 2 МиБ JSON с учётом
экранирования. Для остальных маршрутов лимит составляет 320 000 байт.
Для локальной проверки
синхронизации нажмите «Обновить с HH» дважды и убедитесь, что у владельца
отображается одна карточка на каждый ID и сохраняется выбор для отклика.

В «Настройках» можно управлять уведомлениями Telegram о черновиках,
подтверждённых откликах, ошибках и приглашениях из подключённой почты HH,
а также скачать текущий список откликов в CSV. Gateway хранит настройки
через `user_service`: `PUT /api/v1/users/me/applications/notifications`
принимает `disabled_events` из `draft`, `applied`, `attention` и
`invitation`. `PUT /api/v1/users/me/applications/resume` принимает
`resume_id` своего резюме с заполненным опытом. Оба маршрута требуют JWT.

### Первый запуск

1. Выполните `docker compose up -d --build` и дождитесь здорового `nginx`.
   Для нестандартного порта Nginx укажите соответствующий `APP_PUBLIC_ORIGIN`.
2. Используйте существующий логин или нажмите «Создать аккаунт» в панели.
   В development регистрация доступна по умолчанию. В production для создания
   владельца задайте случайный `APP_ENROLLMENT_TOKEN` и введите его в поле «Код
   приглашения». При регистрации напрямую через API передайте этот код в
   заголовке `X-Enrollment-Token`. После создания аккаунта удалите токен из
   окружения и пересоздайте Gateway. В production публикуйте панель через HTTPS
   и задайте публичный HTTPS-адрес в `APP_PUBLIC_ORIGIN`.
3. Импортируйте или создайте резюме в разделе «Резюме» и выберите его для анализа. Укажите
   `APPLICATION_AI_KEY` и `APPLICATION_AI_MODEL` для совместимого Chat
   Completions провайдера. Провайдер получает описание вакансии и факты из
   выбранного резюме. Без модели письмо можно написать вручную.
4. Добавьте ссылку HH и описание вакансии. Режим по умолчанию сохраняет
   черновики. Порог автоотклика по умолчанию 85/100, лимит 5 попыток в сутки
   по Москве. При неполных данных, сомнительном мэтче или анкете откройте
   вакансию для ручной проверки.

### Вход на HH и отправка

Используйте только свой аккаунт. Учитывайте правила площадки перед включением
живой отправки. Сервис забирает вакансии из уведомлений, а не из HTML-поиска HH.

1. Задайте случайный `HH_BROWSER_TOKEN` (минимум 24 символа) и
   `HH_SESSION_KEY` (32 случайных байта в Base64). Сохраните ключ для
   восстановления. При замене ключа потребуется переподключение.
2. Сохраните [профиль seccomp из репозитория Playwright](https://github.com/microsoft/playwright/blob/v1.65.2/utils/docker/seccomp_profile.json)
   как `backend/hh_browser_service/chromium-seccomp.json` или укажите свой профиль через
   `HH_BROWSER_SECCOMP_PROFILE`. Chromium запускается с sandbox. Browser-сервис
   доступен только на внутренней сети Compose.
3. Запустите `docker compose --profile hh-browser up -d --build`. В панели
   откройте «Площадки» и нажмите «Подключить» у HeadHunter. На компьютере с графическим окружением в
   `backend/hh_browser_service` выполните `npm ci`, `npx playwright install chromium`
   и `npm run connect -- https://ваш-домен` (локально достаточно `npm run connect`).
   Введите код привязки Job Aggregator в терминале. В открытом окне hh.ru
   укажите телефон или почту, дождитесь SMS или письма и введите код
   подтверждения на hh.ru. Если после входа открылась главная HH, перейдите в
   «Мои резюме». Playwright ожидает появления резюме до восьми минут.
   Сервер шифрует проверенный `storageState` с привязкой к владельцу, а панель
   сама обновляет статус подключения и список ID резюме.
4. Выберите резюме HH. Для живой отправки нужен явный флаг
   `HH_LIVE_SUBMISSIONS=true` на сервере и отдельно выбранный режим пользователя.
   Сначала проверьте одну вакансию через ручное подтверждение.
   Неоднозначная форма, CAPTCHA и запрос дополнительной информации переводят
   отклик на проверку. Неизвестный результат после клика блокирует повторную
   отправку. Сопоставьте такую запись с откликами в личном кабинете HH.

#### Автоматическая привязка HH (без CLI)

В панели Next.js привязка HH реализована через два HTTP-маршрута:

```
POST /api/v1/users/me/applications/hh/connect/start   { identifier: "email или телефон" }
POST /api/v1/users/me/applications/hh/connect/verify    { connect_id: "...", code: "код из HH" }
```

1. Пользователь нажимает «Подключить» в разделе «Площадки» → «HeadHunter».
2. Вводит email или телефон, на который hh.ru пришлёт код подтверждения.
3. Незавершённая привязка принадлежит пользователю из JWT и живёт в памяти
   браузерного сервиса до 10 минут. После перезапуска начните привязку заново.
   Новые записи в credentials.json не создаются. Старые данные в Docker volume
   и журналах требуют отдельной очистки по правилам хранения данных.
4. Пользователь вводит код в поле «Код из HH».
5. Панель вызывает `connect/verify` — `hh_browser_service` открывает страницу
   входа hh.ru через Playwright, вводит `identifier`, жмёт «Продолжить»,
   вводит код подтверждения. Если вход успешен — возвращает `storage_state` и
   `resume_ids`. `user_service` шифрует `storage_state` через `HH_SESSION_KEY`
   и сохраняет в `ApplicationSettings`.
6. Панель обновляет workspace — HH показывается как «Подключено», список
   резюме в «Площадках» → «Правила откликов» обновляется.

Без резюме привязка разрешена только при независимом подтверждении входа.
До выбора резюме доступен только режим черновиков. Обновляйте user_service и
hh_browser_service вместе, так как проверка теперь требует владельца и признака verified.

Браузерный процесс скрыт — `headless` Chromium работает внутри контейнера.

CLI-версия (`npm run connect`) остаётся для отладки и ручного восстановления.

#### Селекторы hh.ru в `login.js`

Файл `backend/hh_browser_service/src/login.js` использует следующие CSS-селекторы
страницы входа hh.ru (проверены на `hh.ru/account/login`):

- `input[data-qa="magritte-phone-input-national-number-input"]` — поле ввода email/телефон;
- `button[data-qa="submit-button"]` — кнопка «Продолжить»/«Войти»;
- `input[data-qa="magritte-pincode-input-field"]` — поле ввода кода подтверждения.

Если hh.ru изменит разметку, обновите эти селекторы в `login.js`.

### Почта и Telegram

- Подключите отдельную папку почты с проверенными официальными уведомлениями HH
  через IMAP/TLS. Укажите `APPLICATION_IMAP_HOST`, `APPLICATION_IMAP_USER`,
  пароль приложения `APPLICATION_IMAP_PASSWORD`, имя папки
  `APPLICATION_IMAP_FOLDER` и UUID владельца `APPLICATION_IMAP_OWNER` из
  `/api/v1/auth/me`. Worker проверяет непрочитанные письма и сохраняет прямые
  ссылки на вакансии. Для анализа и автоотклика нужно дополнить карточку полным
  описанием и данными, которые требуются фильтрами.
- Задайте имя бота без `@` и токен через `APPLICATION_TELEGRAM_BOT` и
  `APPLICATION_TELEGRAM_TOKEN`. В настройках получите одноразовую ссылку,
  откройте её в Telegram и нажмите Start в личном чате с ботом. Панель
  автоматически покажет статус подключения. Бот уведомляет о черновиках, ошибках,
  отправках и приглашениях в письмах. IMAP и Telegram polling рассчитаны на
  одну реплику worker.

HTTP-маршруты панели описаны в Swagger под тегом `applications`. Локальный
сценарий проверки авторизации, дедупликации и изоляции аккаунтов запускается
командой `node backend/postman/applications.smoke.mjs` на отдельной тестовой БД.

### Личные данные и шаблоны

В разделе «Резюме» панель читает и сохраняет профиль через GET и PUT
`/api/profile` (Gateway — `/api/v1/users/me/profile`). Блок job_preferences содержит
desired_salary_rub и replies (до 20 пар title и text). Старые клиенты,
которые не передают этот блок, сохраняют текущую зарплату и шаблоны.
При передаче блока пустой массив replies очищает шаблоны, отсутствие
desired_salary_rub очищает сумму. Эти данные принадлежат профилю пользователя.
Они не меняют исходные резюме и данные для входа.

При выключенном ИИ (connections.ai_available) готовые ответы можно
редактировать в «Резюме» и копировать в «Переписке». Подстановка {имя}
и {зарплата} происходит в браузере. Автоматической отправки сообщений нет.

### Telegram в настройках аккаунта

Для входа через OpenID Connect зарегистрируйте в BotFather адрес сайта и точный
адрес возврата на главную страницу (например, `https://example.org/`).
Оставьте алгоритм RS256. В `.env` задайте `TELEGRAM_OIDC_CLIENT_ID`,
`TELEGRAM_OIDC_CLIENT_SECRET` и `TELEGRAM_OIDC_REDIRECT_URI`. Используйте
`APPLICATION_TELEGRAM_TOKEN` того же бота. Пересоздайте `user_service` после
изменения окружения. Секреты остаются на сервере.

`POST /api/v1/users/me/applications/telegram/login` с телом `{}` возвращает
URL для авторизации. На возврате тот же пользователь отправляет `{code, state}`
на этот маршрут. Ссылка действует 10 минут. Успешный вход привязывает Telegram
для уведомлений. В настройках также доступна привязка через бота.

Для проверки откройте «Настройки», войдите в Telegram и подтвердите разрешение
на сообщения. После возврата проверьте статус, затем отключите тестовый
аккаунт в настройках. Повторное использование старого state должно завершиться
ошибкой.

### Почасовой сбор открытых вакансий HH и Хабр Карьеры

Для совместного импорта укажите в локальном `.env` непустые `HH_BROWSER_TOKEN`
и `REDIS_PASSWORD`, затем задайте параметры поиска и частоты запросов.

```dotenv
PARSER_SOURCES=hh_hybrid,habr
HH_PARSING_HOURLY=true
PARSER_HH_REQUEST_DELAY=5s
PARSER_HH_DETAIL_WORKERS=auto
PARSER_HABR_DETAIL_WORKERS=auto
HH_AREA=
PARSER_QUERY=
```

```bash
docker compose --profile parser --profile hh-browser up -d --build
docker compose logs -f parser_service
```

Для production используйте базовый файл и production override.

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml --profile parser --profile hh-browser up -d --build
```

Пустые `HH_AREA` и `PARSER_QUERY` оставляют глобальную выдачу HH. Парсер
разбивает переполненные выборки по профессиям и регионам. Глубина выдачи
ограничена, поэтому сбор всех вакансий не гарантирован. `HH_PARSING_HOURLY=false`
отключает автоматические проходы HH. Ручные задачи и цикл Хабра остаются активны.

В режиме `hh_hybrid` обычный 403 отдельной закрытой вакансии даёт в логах
`vacancy_restricted`. Парсер пропускает эту версию карточки на сутки и продолжает
очередь. При 403 на поиске или 403 с `Retry-After` без признаков CAPTCHA парсер
сохраняет паузу в Redis и проверяет доступ через 24 часа или позже, если этого
требует `Retry-After`. При CAPTCHA или требовании входа нужна ручная проверка.
Playwright используется только для успешно полученной страницы с неподдерживаемой
разметкой. Подробности в [инструкции парсера](backend/parser_service/README.md).
