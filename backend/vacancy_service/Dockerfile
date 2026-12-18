FROM golang:1.25-alpine AS base

WORKDIR /app

COPY go.mod go.sum ./
RUN go mod download

COPY . .

FROM base AS development

RUN CGO_ENABLED=0 go build -o /usr/local/bin/vacancy-healthcheck ./cmd/healthcheck

EXPOSE 50051

CMD ["go", "run", "./cmd/app"]

FROM base AS builder

RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/vacancy-service ./cmd/app
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/vacancy-healthcheck ./cmd/healthcheck

FROM alpine:3.22 AS production

ENV LOG_DIR=/var/log/vacancy-service

RUN apk add --no-cache ca-certificates tzdata \
    && addgroup -S -g 10001 app \
    && adduser -S -u 10001 -G app app \
    && mkdir -p /var/log/vacancy-service \
    && chown -R app:app /var/log/vacancy-service

COPY --from=builder /out/vacancy-service /usr/local/bin/vacancy-service
COPY --from=builder /out/vacancy-healthcheck /usr/local/bin/vacancy-healthcheck

USER app

EXPOSE 50051

CMD ["/usr/local/bin/vacancy-service"]
