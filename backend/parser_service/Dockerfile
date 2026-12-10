FROM golang:1.25-alpine AS base
WORKDIR /app
COPY go.mod go.sum ./
RUN go mod download
COPY . .

FROM base AS development
CMD ["go", "run", "./cmd/app"]

FROM base AS builder
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/parser-service ./cmd/app

FROM alpine:3.22 AS production
RUN apk add --no-cache ca-certificates tzdata \
    && addgroup -S -g 10001 app \
    && adduser -S -u 10001 -G app app
COPY --from=builder /out/parser-service /usr/local/bin/parser-service
USER app
CMD ["/usr/local/bin/parser-service"]
