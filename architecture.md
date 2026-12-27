# Tomato Live — Architecture

Clean overview of the system diagram, data model, key flows, and trade-offs.

---

## 1. System Diagram

```mermaid
flowchart LR
  Customer["Customer"] --> Server["Delivery Server"]
  Server -- "Live updates (SSE)" --> Customer
  Restaurant["Restaurant"] --> Server
  Rider["Rider (pings every 5s)"] --> Server
  Server --> DB["Main Database\n(Source of truth)"]
  Server --> Memory["Fast Live Memory\n(Spots & queue)"]
  Memory --> Worker["Background Helper\n(30s offer timer)"]
  Worker -- "Assigns rider safely" --> DB
```

---

## 2. Data Model

```mermaid
erDiagram
  USERS ||--o| CUSTOMERS : "has profile"
  USERS ||--o| RESTAURANTS : "has profile"
  USERS ||--o| RIDERS : "has profile"
  RESTAURANTS ||--o{ MENU_ITEMS : "offers"
  ORDERS ||--o{ ORDER_ITEMS : "contains"
  ORDERS ||--o{ PAYMENT_EVENTS : "records"
  ORDERS ||--o{ RIDER_OFFERS : "dispatches"
  RIDERS ||--o{ RIDER_OFFERS : "receives"

  USERS {
    uuid id PK
    text role
  }
  RIDERS {
    uuid user_id PK
    int capacity
    int active_orders
    bool is_online
  }
  ORDERS {
    uuid id PK
    text status
    text payment_status
    numeric total
    text idempotency_key
  }
  PAYMENT_EVENTS {
    text event_id PK
    text event_type
    numeric amount
  }
  RIDER_OFFERS {
    uuid id PK
    text status
    timestamptz expires_at
  }
```

- **Fast Live Memory:**
  - `riders:geo` — latest rider `(lat, lng)` coordinates
  - `riders:last_ping` — last ping timestamp (silent `>= 60s` = offline)
  - `order-dispatch` — background queue for dispatch, retries, and 30s timeouts

---

## 3. Core Flows

### Preventing Double Assignment & Rider Overload

```mermaid
flowchart TD
  A["Rider A taps Accept"] --> DB["Main Database (Locks order)\n1. Still open & under 30s?\n2. Nobody assigned yet?\n3. Rider has free space?"]
  B["Rider B taps Accept"] --> DB
  DB --> Win["Rider A: Assigned"]
  DB --> Lose["Rider B: Already taken"]
```

### Late Accepts & Silent Riders

```mermaid
flowchart LR
  Offer["Offer sent (30s window)"] --> Expire["Timer runs out"]
  Expire --> Reject["Late accept rejected"]
  Reject --> Next["Next closest free rider offered"]
```

### Safe Payments

```mermaid
flowchart TD
  In["Payment event arrives"] --> Sig{"Valid secret stamp\n& recent time?"}
  Sig -- "No" --> Reject["Rejected"]
  Sig -- "Yes" --> Dup{"Already seen\nthis ID?"}
  Dup -- "Yes" --> Skip["Safely ignored"]
  Dup -- "No" --> Paid{"Already paid\nearlier?"}
  Paid -- "Yes" --> Keep["Keep as Paid"]
  Paid -- "No" --> Save["Update status\n(3 failures = auto-cancel)"]
```

### Grounded AI Support (Tool Calls)

```mermaid
flowchart TD
  Q["Customer asks:\n'Where is my order?' / 'Why is it late?'"] --> T1["Check real order status"]
  T1 -- "Not found" --> NotFound["Stop & say not found"]
  T1 -- "Found" --> T2["Check rider assignment & offers"]
  T2 --> T3["Check rider live spot & ETA"]
  T3 --> T4["Classify delay reason\n(payment, cooking, rider, on way)"]
  T4 --> Ans["Clear, grounded answer"]
```

---

## 4. Trade-offs (Our Flows)

| Our flow / decision | Benefit | Trade-off we accept |
| --- | --- | --- |
| **Background worker for dispatch** | Marking an order ready responds immediately; slow rider searches and 30s timers never block the restaurant. | Assignment happens a moment later asynchronously instead of inside the same request. |
| **Fast live memory for 5s rider pings** | Handles high-frequency location updates smoothly without overwhelming the main database. | If memory restarts, riders briefly appear offline until their next 5-second ping arrives. |
| **Row locks inside the main database for accepts** | Single source of truth prevents double assignment, overload, and late accepts in one step. | Concurrent accepts on the same order wait briefly in line (acceptable for correctness). |
| **One-way live stream for tracking** | Simple, lightweight, automatic reconnects, and clean memory release when the customer closes the page. | In-memory fan-out is scoped to a single server instance until swapped for shared Pub/Sub. |
| **First payment success wins** | A delayed failure message can never undo a paid order or cause endless retries. | Requires keeping a log of seen payment IDs so duplicates are recognized safely. |
| **Rules before AI answers** | Customers never receive a made-up status, ETA, or delay reason. | Phrasing is concise and factual rather than free-form conversation. |
| **Straight-line ETA estimates** | Free, instant, and works reliably under heavy load with zero external API rate limits. | Does not reflect live road detours or traffic jams. |
