.PHONY: run build test vet check proto-generate

run:
	go run ./cmd/app

build:
	go build -o bin/parser-service ./cmd/app

test:
	go test ./...

vet:
	go vet ./...

check: vet test build

proto-generate:
	$(MAKE) -C ../.. proto-generate
