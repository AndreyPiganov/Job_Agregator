# AGENTS.md

Этот файл задаёт архитектурные и рабочие правила для всего репозитория. Перед
изменением конкретного сервиса сначала изучите соседние файлы его текущего
модуля, соответствующий protobuf-контракт и корневой `README.md`.

Цель проекта — коммерчески понятная архитектура без формального
переусложнения. Разделяйте реальные ответственности, но не создавайте отдельный
класс или файл для каждого метода только ради соответствия шаблону.

[Общая карта взаимодействий в Miro](https://miro.com/app/board/uXjVE_snyIQ=/?moveToWidget=3458764694272401707&cot=14)
и [указатель схем в README](README.md#job-aggregator) помогают найти владельца
операции. Проверяйте текущие маршруты по контроллерам, RPC по `backend/contracts`,
запуск и порты по Compose. Ветки с пометкой «проект» на карте описывают планы.

## Каталоги проекта

- `backend/` содержит сервисы, protobuf-контракты и проверки HTTP API.
- `frontend/` содержит панель Next.js.
- `inf/` содержит конфигурацию Nginx и Redis. Compose-файлы и Makefile находятся в корне.

## Границы сервисов

- `web_app` — панель Next.js. Nginx отправляет сюда страницы и маршруты панели,
  а `/api/v1` направляет в Gateway. Панель обращается к backend через Gateway.
- `gateway_service` — единственный публичный HTTP API бэкенда. Здесь находятся HTTP
  controllers/DTO, Swagger, Passport JWT, HTTP-to-gRPC mapping и кэш чтения.
- `auth_service` — владелец identity, email/телефона для входа, password/OAuth
  credentials, ролей, статуса доступа, JWT и refresh-сессий.
- `user_service` — владелец user anchor, публичных контактов, профиля,
  образования, опыта, резюме, настроек, привязок площадок, откликов и заданий
  отправки. Проверяйте принадлежность пользовательских данных по авторизованному
  пользователю. Общий каталог вакансий и персональный отклик — разные записи.
- `vacancy_service` — владелец компаний и вакансий. Он предоставляет только
  внутренний gRPC API; не возвращайте в него HTTP transport.
- `backend/contracts` — единственный источник межсервисных protobuf-контрактов.
- `parser_service` — Go worker получения вакансий из внешних источников и
  передачи нормализованных данных в `vacancy_service` через unary gRPC.
  Управляет расписанием, лимитами и очередью описаний HH. Публичный сбор
  работает без пользовательской сессии площадки.
- `hh_browser_service` — внутренний HTTP-сервис браузерных операций HH.
  Публичный резерв парсера отделён от операций с аккаунтом пользователя.

Не дублируйте ownership. Например, пароль не хранится в `user_service`, а
контактные данные профиля не нужно получать из `auth_service` при каждом чтении
пользователя.

## Межсервисное взаимодействие

- Внутренние RPC используют unary gRPC. Браузерный сервис доступен по
  внутреннему HTTP. Ручной поиск HH асинхронный. Gateway проверяет JWT,
  ставит задачу в `parser_queue` и ограничивает доступ к статусу владельцем.
  Go-воркер выполняет поиск и передаёт пакеты в `BatchCreateVacancies`.
  Статус `completed` означает, что поиск завершён. Описания могут ещё загружаться.
- Регистрация синхронно вызывает `UserService/CreateUser`. Этот RPC должен
  оставаться идемпотентным, чтобы можно было продолжить `PENDING` регистрацию.
- Разделяйте хранилища. В `redis` находятся кэш Gateway (DB 0) и сессии Auth
  (DB 1). Отдельный `parser_queue` хранит задания HH, курсоры и паузы на
  постоянном томе. Очередь отправки откликов принадлежит `user_service`
  и хранится в PostgreSQL.
- Generated NestJS gRPC clients возвращают `Observable`, но прикладной код
  работает с `Promise` через общий `createUnaryGrpcClientProxy`.
- Не размножайте `firstValueFrom`, `timeout`, `executeGrpcRequest` и одинаковый
  try/catch по каждому client-методу. Таймаут и преобразование gRPC-ошибок
  настраиваются один раз в proxy.
- `ValidateAccessToken` не вызывается для каждого HTTP-запроса. Gateway локально
  проверяет access JWT; RPC предназначен для будущих чувствительных операций,
  которым нужна актуальная сессия/identity.

### Переписка — проект, схемы 05–07

В текущем стеке отсутствуют `messaging_service`, Kafka, transactional outbox
и WebSocket для чатов. Не вводите их попутно при изменениях парсера или
пользовательских привязок. Для отдельной задачи по [реализации переписки](README.md#проект-переписки)
используйте следующие границы.

- `user_service` остаётся владельцем привязки. Изменение состояния и запись
  события в outbox выполняются в одной транзакции. `platform.connected`
  запускает первичную синхронизацию, `platform.disconnected` останавливает
  задания, `platform.session.expired` ставит их на паузу для этого аккаунта.
- `messaging_service` владеет диалогами, сообщениями, вложениями и курсорами.
  Изолируйте данные по пользователю, площадке и привязанному аккаунту.
  Повторная доставка события и повторный импорт страницы не должны создавать
  дубли. История при первичной загрузке не порождает уведомлений о новых письмах.
- Отправка начинается с команды `SendMessage` по gRPC. Проверяйте владельца
  диалога и активность привязки. Для одного диалога повторный `client_message_id`
  возвращает прежний статус. Сохраняйте `pending` и задание атомарно. При
  неопределённом исходе (`unknown`) сверяйте историю до повторной отправки.
- Gateway доставляет обновления по WebSocket только владельцу. После разрыва
  клиент запрашивает изменения по курсору через HTTP. Не передавайте в Kafka
  или логи cookies, токены, пароли и содержимое личной переписки.
- При реализации проверьте изоляцию двух аккаунтов, повтор события, потерю
  ответа площадки, отключение привязки во время синхронизации и восстановление
  после обрыва WebSocket.

## NestJS: структура модулей

Используйте feature-first структуру `src/modules/<feature>`. Внутри одного
бизнес-модуля допустимы:

```text
<feature>.module.ts
<feature>.controller.ts
services/
repositories/
clients/
mappers/
interfaces/
constants/
dto/                    # только в HTTP Gateway
utils/                  # только чистые предметные helpers
```

Не обязательно создавать все каталоги: добавляйте их, когда в модуле реально
есть соответствующая ответственность. Сохраняйте текущий локальный стиль
модуля, если перенос не является частью задачи.

- Controller занимается только transport boundary: принимает validated input,
  вызывает сервис и формирует transport response.
- Service реализует сценарий и бизнес-правила.
- Repository инкапсулирует Prisma/БД, запросы и транзакции.
- Client инкапсулирует внешний gRPC dependency.
- Mapper преобразует DTO/protobuf/Prisma/domain формы и является
  `@Injectable()`, если используется controller/service через DI.
- Не создавайте отдельный Nest-модуль только для mapper.
- Связанные локальные интерфейсы храните вместе в одном-двух файлах
  `interfaces/<feature>.interfaces.ts`; не нужен файл на каждый маленький type.
- Модульные константы находятся в `constants`, а переиспользуемые
  инфраструктурные вещи — в `src/common`.
- Прикладные ошибки находятся в `common/errors`, exception filters — в
  `common/filters`, error mappers — в `common/mappers`.

Не складывайте feature-specific types/constants/errors в общий каталог без
реального переиспользования.

## Gateway conventions

- Публичные payload и query parameters используют текущий `snake_case` API.
- HTTP input проверяется DTO через глобальный `ValidationPipe`.
- Защищённые маршруты используют `JwtAuthGuard`/Passport JWT. Login, register,
  refresh и logout не защищаются access guard.
- Не добавляйте повторный вызов `auth_service` после успешной локальной проверки
  JWT без требования чувствительной операции.
- gRPC ошибки сначала преобразуются в `UpstreamServiceError`, затем глобальный
  HTTP filter отображает их в HTTP status.
- Проверяйте отсутствующие поля upstream response только если protobuf
  генератор сделал поле optional, а его отсутствие действительно нарушает
  контракт. Не добавляйте универсальные `require/getRequiredGrpcField` wrappers
  без конкретной необходимости.
- Кэш профилей, резюме и вакансий реализуется через `cache-manager` и
  `AppCacheService`. Mutation должна обновлять или инвалидировать связанные
  ключи.
- Кэш не должен быть источником истины и не должен делать запрос недоступным при
  временной ошибке Redis.

## Auth conventions

- Пароли хэшируются через `bcrypt`; не возвращайте и не логируйте password hash.
- Fingerprint токена создаётся библиотекой `js-sha256`, а не самописной
  реализацией SHA-256.
- Для refresh-сессий используется прямой Redis client, потому что rotation и
  revoke требуют атомарных операций и строгого управления ключами/TTL.
  `cache-manager` для auth-сессий не использовать.
- Passport JWT живёт в Gateway. `auth_service` реализует gRPC use cases, выпуск
  токенов и session lifecycle, а не HTTP Passport strategy.
- `email_codes` пока зарезервирована и не участвует в регистрации. Не включайте
  обязательное подтверждение без SMTP/phone verification задачи.
- OAuth-модели не означают, что OAuth flow уже реализован.
- Сохраняйте разбиение auth-модуля на `clients`, `constants`, `interfaces`,
  `mappers`, `repositories` и `services`.

## User conventions

- `CreateUser` создаёт минимальный `User`, обязательный `UserProfile` с именем и
  фамилией и начальный `UserContact` с регистрационным email или телефоном.
- `user_service` не хранит password credentials, auth roles или refresh-сессии.
- Profile, Resume и User остаются отдельными feature-модулями.
- Mapper — DI-класс, repository работает с Prisma, service содержит сценарий.
- Предметные проверки находятся в service. Проверки, необходимые для атомарной
  целостности нескольких записей, могут выполняться внутри repository
  transaction.
- Не возвращайте union-result вида `{ kind: ... }`, если проект уже выражает
  этот исход прикладным исключением.
- Независимые read-запросы можно выполнять через `Promise.all`. Транзакция нужна
  для атомарной записи или согласованного snapshot, а не просто потому, что
  запросов несколько.
- Чистые вычисления, например стаж в месяцах, выносятся в именованный utility,
  но обычные use-case шаги не маскируются под utils.

## Prisma, проверки и ошибки

- TypeScript/Prisma поля остаются в camelCase; физические PostgreSQL имена
  задаются через `@map` и `@@map` в snake_case. Не переводите Prisma API в
  snake_case ради устранения mapper-слоя.
- Известные Prisma errors преобразуются централизованными Prisma exception
  filters/mappers. Не размножайте `isPrismaError` и проверки `P2002/P2003/P2025`
  в каждом service/repository.
- Если смысл одной Prisma-ошибки зависит от конкретного use case, service может
  преобразовать её в предметную ошибку, но общий transport status остаётся в
  filter.
- Protovalidate проверяет внутренние protobuf requests; Gateway DTO проверяют
  HTTP boundary. Не дублируйте те же ограничения вручную в service.
- `trim`, изменение регистра валюты/кодов и парсинг дат являются
  canonicalization/mapping, а не заменой валидации.
- Не используйте `requireInput` для protobuf-полей, обязательность которых уже
  гарантирована Protovalidate, если нет реальной `undefined`-границы generated
  type.

## Vacancy service (Go)

Используйте структуру на основе `evrone/go-clean-template`, адаптированную
под существующий gRPC-only сервис:

```text
cmd/app/                          запуск API, logging и signals
cmd/healthcheck/                   container healthcheck
config/                           конфигурация окружения
internal/app/                      composition root и lifecycle
internal/entity/                   сущности, use-case input/output и ошибки
internal/usecase/contracts.go      интерфейсы сценариев
internal/usecase/vacancy/           реализация связанных сценариев вакансий
internal/repo/contracts.go         repository ports и query criteria
internal/repo/persistent/          PostgreSQL adapter
internal/repo/persistent/db/       schema, SQL и generated sqlc
internal/controller/grpc/          router, interceptors, rpcerror
internal/controller/grpc/v1/       gRPC handlers и mappers
internal/proto/                    generated protobuf Go code
pkg/grpcserver/                    listener и lifecycle gRPC-сервера
pkg/postgres/                      подключение PostgreSQL
pkg/logger/                        настройка логирования
```

- Controller зависит от usecase contracts; реализация use case зависит от
  repo contracts/entity. PostgreSQL реализует repository port; `app` связывает
  concrete dependencies.
- Не разносите каждый метод `UseCase` по отдельному файлу. Делите файл,
  когда появляется самостоятельная ответственность, а не по количеству методов.
- Entity не импортирует protobuf, sqlc, pgx или HTTP/JSON presentation types.
- Handler не содержит SQL и бизнес-правил.
- Use case и repo contracts не импортируют pgx/sqlc или generated protobuf.
- Пакеты `pkg` не импортируют `internal`; регистрацию RPC и health-сервиса
  держите в controller, а не в универсальном gRPC server helper.
- PostgreSQL adapter отвечает за mapping DB rows, SQL details и транзакции.
- `vacancy_service` остаётся gRPC-only; внешний HTTP находится в Gateway.
- Пока схема запускается из embedded idempotent `schema.sql`. Не изображайте это
  как полноценные versioned migrations.
- Salary может отсутствовать. `salary` сохраняет legacy точную сумму;
  `salary_from`/`salary_to` — отдельная форма диапазона с обязательной currency.
  `salary_gross` nullable: неизвестно не равно false. Старым строкам не назначать
  валюту автоматически. Сравнения зарплат выполняются только в одной валюте;
  без currency сравниваются только legacy строки с неизвестной валютой.
- Пустой city означает отсутствие города в источнике. Не подставляйте регион,
  полный адрес или слово Remote в качестве выдуманного города.

## Parser service (Go)

- Используйте `cmd/app`, `config`, `internal/app`, `internal/entity`,
  `internal/usecase/importer`, `internal/client/vacancy` и `internal/proto`.
- Это worker без публичного HTTP API, собственной БД и входного gRPC API.
  Хранением компаний/вакансий и upsert по ссылке владеет Vacancy.
- Source реализует `internal/usecase.Source`: сам управляет страницами,
  source-specific mapping, HTTP и ограничениями источника. Добавляйте реальные
  адаптеры в `internal/source/<source>` только вместе с их реализацией.
- Use case зависит от Source/VacancyWriter, не от HTTP или generated protobuf.
  Client отображает entity в protobuf и ограничивает RPC таймаутом.
- Выбирайте один режим HH в `PARSER_SOURCES`. Допускается добавить `habr`.
  Пустое значение означает idle. Для `hh` (API) и `hh_html` (ограниченный
  HTML-сбор) действует `PARSER_INTERVAL`. Хабр работает в независимом
  почасовом цикле со своим ограничителем запросов.
- `hh_hybrid` и `hh_browser` используют профили Compose `parser` и `hh-browser`.
  Сохраняйте одну реплику на очередь. `HH_PARSING_HOURLY` управляет
  автоматическими обходами HH. Подтверждайте пакеты в Redis после успешной
  записи в Vacancy. Повторный upsert по ссылке должен оставаться безопасным.
- В `hh_hybrid` сначала запрашивайте публичный HTML. Резерв Playwright
  допускается при неподдерживаемой разметке успешного ответа. Сохраняйте общий
  интервал запросов HH (`PARSER_HH_REQUEST_DELAY`, по умолчанию 5 секунд)
  при конкурентной загрузке и переходе на резерв.
- Обычный 403 закрытой карточки пропускает только её версию на 24 часа
  (`vacancy_restricted`). Для 403 поиска или 403 с `Retry-After` без признаков
  проверки доступа сохраняйте `hh:paused`. Проверяйте источник через 24 часа
  или позже, если этого требует `Retry-After`. При CAPTCHA или требовании
  входа нужна ручная проверка. Не сбрасывайте паузы при рестарте.
  См. [правила парсера](backend/parser_service/README.md).
- HTTP transport ограничивает размер ответа, таймаут и частоту запросов.
  Не обходите 401/403/CAPTCHA; токены, полные ответы и контакты не логируются.
  Источники не обращаются к URL из JSON для загрузки деталей: HH строит URL из ID.
- Go protobuf для Parser генерируется из корневых contracts отдельными plugin
  entries в `buf.gen.yaml` с import mapping. Не импортируйте другой Go-сервис
  через его `internal` и не копируйте контракт вручную.
- Mapping источников сохраняет отсутствие зарплаты и её диапазон, нормализует
  RUR/«руб.» в RUB без конвертации сумм. Немесячную зарплату HH пропускает.
  Source ID и исходная дата публикации пока не хранятся отдельно от ссылки.

## Контракты и generated code

- Редактируйте исходные `.proto` в `backend/contracts`, включая
  `user/v1/applications.proto` для откликов. Не правьте generated файлы.
- После изменения контракта выполняйте `make proto-generate`.
- Не меняйте generated Prisma, protobuf, Protovalidate или sqlc code вручную.
- Внешний HTTP DTO может отличаться от protobuf; преобразование выполняется в
  mapper на границе.
- Изменение существующего protobuf field number запрещено. Новые поля получают
  новые номера; удалённые номера/имена резервируются при необходимости.

## Миграции и справочники

- Для `auth_service` и `user_service` создавайте новую Prisma migration. Не
  редактируйте уже применённую миграцию для изменения текущей схемы.
- Reference data заполняется идемпотентными migration SQL/seed scripts с
  предсказуемыми натуральными кодами там, где они существуют.
- После Prisma schema/migration изменений выполняйте generate, validate, тесты
  и build соответствующего сервиса.
- Не удаляйте пользовательские или чужие изменения из dirty worktree.

## Docker и окружения

- У каждого реализованного микросервиса один многостадийный `Dockerfile`
  со стадиями `development` и `production`; общие шаги сборки не дублируются.
- `docker-compose.yml` содержит общую конфигурацию, а автоматически подключаемый
  `docker-compose.override.yml` выбирает development-настройки по умолчанию.
- Production явно объединяет `docker-compose.yml` и `docker-compose.prod.yml`;
  dev override не должен попадать в production-команды или CI.
- Режим Node.js задаётся через `NODE_ENV`; состав образа выбирается через
  `build.target`. Production остаётся последней стадией Dockerfile.
- Production Vacancy запускается через `USER app` (UID/GID `10001:10001`).
  Права на bind mount файловых логов подготавливаются на хосте при развёртывании;
  entrypoint с root/chown при старте не используется.

## Проверка изменений

Запускайте проверки пропорционально затронутому коду:

```bash
make vacancy-check
make parser-check
make gateway-check
make auth-check
make user-check
make check
```

Для инфраструктурных изменений дополнительно:

```bash
make config
make prod-config
```

Для contract/DB generation:

```bash
make proto-generate
make sqlc-vet
make sqlc-generate
```

Не запускайте одну и ту же падающую команду много раз. Сначала определите,
является ли причина кодом, окружением WSL/sandbox, отсутствующим dependency или
недоступной инфраструктурой, затем выберите одну осмысленную проверку.

## Поддержание документации

При изменении межсервисного потока сверяйте общую карту 00 и соответствующую
детальную схему. Если доска не обновлена, укажите расхождение в итоговом отчёте.
Отмечайте запланированные компоненты отдельно от работающих.

При изменении публичного route, payload name, порта, env-переменной, команды,
границы ownership или структуры сервиса одновременно обновляйте:

- корневой `README.md`;
- Swagger decorators/DTO, если меняется HTTP API;
- `.env.example` и оба Compose-файла, если меняется конфигурация;
- Postman/smoke flow, если меняется публичный сценарий;
- этот `AGENTS.md`, только если изменилось долговременное архитектурное правило.
