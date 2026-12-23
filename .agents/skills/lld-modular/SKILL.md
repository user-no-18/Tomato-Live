---
name: lld-modular
description: Enforce modular, loosely coupled Low-Level Design (LLD) with strict layer boundaries, dependency injection, and zero framework leakage.
---

# Modular LLD Rules

## 1. Strict Layer Separation (Never Mix Responsibilities)
Every feature must be split into independent layers with one-way dependencies:
- **Routes / Controllers (`*.routes.ts`, `*.controller.ts`)**: HTTP only. Parse `req`, call one service method, return `res`. Zero SQL, zero Redis calls, zero business rules.
- **Services (`*.service.ts`)**: Pure business logic (state transitions, dispatch rules, ETA math, webhook checks). **Never import `express`, `Request`, or `Response` here.**
- **Repositories / Stores (`*.repo.ts`, `*.store.ts`)**: Data access only (PostgreSQL queries, Redis GEO/TTL commands). Return plain domain objects—no HTTP status codes or Express errors.

## 2. Independent & Testable Modules
- **Inject dependencies, don't hardcode singletons:** Pass DB/Redis/Queue/Clock clients into service constructors or factory functions so any module can be unit-tested in isolation without booting the server.
- **Domain boundaries:** Modules talk to each other through explicit service methods or events/queues—never reach directly into another module's database tables or Redis keys.
- **Small, single-purpose functions:** If a function handles both validation, locking, and notification, split it.

## 3. Anti-Slop LLD Guardrail (Practical, Not Academic)
- **No fake abstractions:** Do not create `IXyzRepository` interfaces or `BaseAbstractManager` classes unless there are genuinely two implementations (e.g., real vs. mock in tests, or swappable storage).
- **Plain types over heavy classes:** Prefer explicit TypeScript types/interfaces for inputs and outputs (`CreateOrderInput`, `OrderRecord`) over bloated ORM entities leaking across layers.

## 4. Mandatory Pre-Code Contract
Before writing any new module or refactoring an existing one, output a 4-line boundary card and wait for confirmation:
1. **Responsibility:** What single job this module owns.
2. **Inputs / Outputs:** Exact typed contract.
3. **Dependencies:** Only what gets injected into it.
4. **Blindness:** What this module explicitly refuses to know about (e.g., *"Doesn't know HTTP exists; doesn't know how Redis stores rider keys"*).