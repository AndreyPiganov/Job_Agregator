# Реализация парсинга вакансий с hh.ru

## Архитектура

```
Frontend (Кнопка "Запустить парсинг")
    ↓ POST /api/v1/vacancies/parse
Gateway Service (VacancyParsingModule)
    ↓ gRPC GetHhSession(user_id)
User Service (получение storage_state из БД)
    ↓ HTTP POST /vacancies (с storage_state)
HH Browser Service (парсинг через Playwright)
    ↓返回 parsed vacancies
Gateway Service (VacancyService.createBatch)
    ↓ gRPC BatchCreateVacancies
Vacancy Service (upsert по link - проверка дубликатов)
```

## Компоненты

### 1. Proto Contracts (`backend/contracts/user/v1/applications.proto`)
- Добавлен RPC `GetHhSession` для получения storage_state пользователя
- Сгенерирован код для всех сервисов через `buf generate`

### 2. User Service
- **Controller**: добавлен метод `getHhSession`
- **Service**: метод возвращает `{ storage_state, connected }` из `ApplicationSettings.hhSession`

### 3. Gateway Service (`src/modules/vacancy-parsing/`)
- **Clients/UserServiceClient**: gRPC клиент для получения сессии HH
- **Services/VacancyParsingService**: 
  - Получает storage_state через UserServiceClient
  - Вызывает hh_browser_service `/vacancies` endpoint
  - Сохраняет вакансии через VacancyService.createBatch (upsert по link)
- **Controllers/VacancyParsingController**: `POST /api/v1/vacancies/parse`
- **DTO**: ParseVacanciesDto (query, area опциональны)

### 4. HH Browser Service (`backend/hh_browser_service/`)
- Endpoint `POST /vacancies` принимает `{ storage_state, query, area }`
- Использует Playwright для парсинга списка вакансий
- Возвращает `{ vacancies: [...] }`

### 5. Frontend (`frontend/features/applications/dashboard.tsx`)
- Добавлена кнопка "Запустить парсинг" в раздел вакансий
- Вызывает `POST /api/v1/vacancies/parse`
- Показывает результат: добавлено X, пропущено Y дубликатов

## Проверка дубликатов

Дубликаты проверяются на уровне БД через `UpsertVacancy` в vacancy_service:
- UNIQUE constraint по полю `link`
- При повторном парсинге существующие вакансии обновляются, а не дублируются

## Конфигурация

Требуемые env переменные:
- `HH_BROWSER_URL` — URL hh_browser_service (например `http://localhost:3080`)
- `HH_BROWSER_TOKEN` — токен для авторизации в hh_browser_service
- `grpc.user.url` — gRPC адрес user_service

## Запуск

1. Убедитесь, что пользователь подключил HH.ru через `/connect/start` и `/connect/verify`
2. Нажмите кнопку "Запустить парсинг" в разделе вакансий на фронтенде
3. Дождитесь завершения (пока синхронный режим)

## Следующие шаги (TODO)

- [ ] Асинхронный режим с поллингом статуса
- [ ] Расписание "раз в час" (cron или scheduler)
- [ ] Логирование прогресса парсинга
- [ ] Обработка ошибок парсинга (401/403/CAPTCHA от hh.ru)

## Тестирование

```bash
# Проверка компиляции
make gateway-check
cd frontend && npm run typecheck

# Запуск сервисов
docker-compose up -d

# Тест endpoint
curl -X POST http://localhost:3000/api/v1/vacancies/parse \
  -H "Authorization: Bearer <jwt_token>" \
  -H "Content-Type: application/json" \
  -d '{}'
```

## Асинхронный режим и расписание

### Асинхронный парсинг

API endpoint `POST /api/v1/vacancies/parse` теперь возвращает `taskId` сразу:

```json
{
  "taskId": "uuid-here",
  "status": "pending",
  "message": "Parsing started"
}
```

Для проверки статуса используйте:
- `GET /api/v1/vacancies/parse/:taskId` — статус конкретной задачи
- `GET /api/v1/vacancies/parse` — список всех задач пользователя

Статусы задач:
- `pending` — задача создана, ожидает запуска
- `running` — парсинг выполняется
- `completed` — завершено успешно
- `failed` — ошибка

### Автоматическое расписание

Для включения автоматического запуска раз в час установите в `.env`:

```bash
PARSING_SCHEDULE_ENABLED=true
PARSING_SCHEDULE_INTERVAL_MS=3600000  # 1 hour
```

Scheduler будет запускать парсинг для всех пользователей с подключённым HH.ru.

**Важно**: Метод `getUsersWithHhConnected()` пока возвращает пустой массив. Нужно реализовать получение списка пользователей через gRPC или прямой запрос к БД user_service.

### TODO для полной реализации расписания

1. Добавить RPC в proto contracts для получения всех пользователей с HH подключением
2. Или реализовать прямой доступ к БД user_service из gateway (не рекомендуется)
3. Реализовать метод `getUsersWithHhConnected()` в UserServiceClient
