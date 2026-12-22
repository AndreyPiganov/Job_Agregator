# HH Browser Service - Vacancies API

## Эндпоинт `/vacancies`

Парсинг списка вакансий с hh.ru через браузер.

### Публичный поиск Go-парсера

Для списка передайте `{"public_search":true,"page":0,"roles":["96"],"fresh":true}`. Параметры query и area необязательны, пустой регион оставляет глобальный поиск. Ответ содержит cards, groups, areas, next, total и limit. Для описаний передайте `{"public_search":true,"ids":["12345678"]}`. Ответ содержит details в порядке запроса. Оба режима требуют служебный Bearer-токен и создают пустой контекст браузера.

Внутренний GET /health возвращает public_search_slots. Это общий лимит одновременных запросов public_search, включая страницы поиска и пакеты описаний. При насыщении сервис отвечает HTTP 503. Публичный поиск не использует два слота остальных операций.

В ответе 502 на запрос публичных вакансий reason различает captcha, login_redirect, access_denied, unexpected_redirect, rate_limited, upstream_http, timeout и browser_error. Поле status — код страницы HH, 0 при отсутствии кода. При наличии Retry-After он передаётся парсеру в retryAfter.

### Прежний формат запроса

```http
POST /vacancies
Authorization: Bearer <HH_BROWSER_TOKEN>
Content-Type: application/json

{
  "storage_state": "<JSON-encoded browser state>",
  "query": "python developer",     // необязательно, поиск по ключевым словам
  "area": "1",                      // необязательно, ID региона (Москва=1)
  "max_pages": 3,                   // максимум страниц для парсинга (1-10)
  "per_page": 20                    // вакансий на страницу (1-50)
}
```

### Ответ

```json
{
  "vacancies": [
    {
      "id": "12345678",
      "link": "https://hh.ru/vacancy/12345678",
      "title": "Python Developer",
      "company_name": "Tech Corp",
      "city": "Москва",
      "description": "Требуется Python разработчик...",
      "salary_from": 100000,
      "salary_to": 200000,
      "currency": "RUB"
    }
  ],
  "complete": true
}
```

### Ошибки

- `400 Bad Request` - невалидный storage_state или параметры
- `401 Unauthorized` - неверный токен
- `502 Bad Gateway` - ошибка браузера или недоступна страница поиска
- `503 Service Unavailable` - браузер занят (другой запрос обрабатывается)

### Пример использования из parser_service

```go
// В parser_service нужно создать новый source который вызывает этот эндпоинт
type HHBrowserSource struct {
    client   *http.Client
    baseURL  string
    token    string
}

func (s *HHBrowserSource) Fetch(ctx context.Context, emit func([]entity.Vacancy) error) error {
    // 1. Получить storage_state из БД или конфигурации
    // 2. Отправить POST запрос на /vacancies
    // 3. Обработать ответ и вызвать emit для каждой вакансии
}
```

## Примечания

- Эндпоинт использует существующую авторизацию через `HH_BROWSER_TOKEN`
- Требует валидный `storage_state` с авторизованной сессией hh.ru
- Ограничен concurrent requests (максимум 2 параллельных запроса)
- Соблюдает rate limits hh.ru через задержки в браузере
