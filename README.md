# Backend Async Challenge Starter (NestJS + MongoDB + RabbitMQ)

This repository is a **starter template** for a take-home exercise that tests:
- async communication between backend services
- eventual consistency
- idempotent consumers
- duplicate event handling
- stock reservation / release flows

It includes:
- `order-service` (NestJS)
- `inventory-service` (NestJS)
- `rabbitmq`
- `mongodb-order`
- `mongodb-inventory`
- `docker-compose.yml`

## Architecture

### order-service
Responsible for:
- creating orders
- storing order state
- publishing `OrderCreated` and `OrderCancelled`
- consuming `InventoryReserved` and `InventoryRejected`

### inventory-service
Responsible for:
- managing stock
- consuming `OrderCreated` and `OrderCancelled`
- reserving / releasing stock
- publishing `InventoryReserved` and `InventoryRejected`

### Messaging
RabbitMQ is used for async service communication.

Suggested event flow:
1. `POST /orders` creates an order with `PENDING`
2. order-service publishes `OrderCreated`
3. inventory-service consumes it and tries to reserve stock
4. inventory-service publishes `InventoryReserved` or `InventoryRejected`
5. order-service consumes result and updates order state

### Included in starter
- project structure
- NestJS module layout
- MongoDB connection setup
- RabbitMQ connection helper
- sample schemas / DTOs / controllers
- docker files
- compose file
- health endpoints
- placeholder publish / consume services

## Local run

```bash
docker compose up --build
```

## Running tests

Tests run inside Docker — no local Node.js required.

```bash
# Unit tests — mocked DB and RabbitMQ, fast
docker compose --profile test run --rm --build inventory-test npm run test:unit

# All tests
docker compose --profile test run --rm --build inventory-test npm test
```

### What is tested

**Unit tests** (`inventory.service.spec.ts`) — mock Mongoose and RabbitMQ, verify
business logic in isolation:
- Sufficient stock → `InventoryReserved` published
- Insufficient stock → `InventoryRejected` published
- Partial failure (second item fails) → `InventoryRejected`, no stock touched
- Duplicate `OrderCreated` (RESERVED) → re-publishes, no DB writes
- Duplicate `OrderCreated` (FAILED) → re-publishes rejected, no DB writes
- Duplicate `OrderCreated` (RELEASED) → silent skip
- Cancellation releases stock and marks reservation `RELEASED`
- Duplicate `OrderCancelled` → stock restored only once
- Cancellation with no RESERVED reservation → no-op
