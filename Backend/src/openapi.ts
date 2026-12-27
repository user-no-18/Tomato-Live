export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'Tomato API',
    version: '1.0.0',
    description:
      'Interactive API docs for testing valid flows and tricky edge cases (idempotency, price tampering, state transitions, signed webhooks, payment failure & auto-cancel). Seeded IDs come from supabase/seed.sql.',
  },
  tags: [
    { name: 'Orders', description: 'Idempotent order creation, retrieval, state machine transitions, and live SSE tracking' },
    { name: 'Riders', description: 'Rider location pings, active offers, and atomic offer acceptance' },
    { name: 'Payments', description: 'Signed mock payment webhook with replay protection and auto-cancel' },
    { name: 'Support', description: 'Grounded AI order support & delay reason classification (never invents a status)' },
    { name: 'Eval', description: 'Evaluation actor creation hook (enabled when EVAL_HOOKS_ENABLED=true)' },
  ],
  paths: {
    '/api/orders': {
      post: {
        tags: ['Orders'],
        summary: 'Create an order (idempotent)',
        description:
          'Creates an order in PLACED / PENDING state. Totals are always computed server-side from public.menu_items. Reusing the same Idempotency-Key with the same payload returns 200 (replay); reusing it with a different payload returns 409 IDEMPOTENCY_CONFLICT.',
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: 'Idempotency-Key',
            in: 'header',
            required: true,
            description: 'Customer-scoped idempotency key (1–255 chars). Try omitting it or reusing it with a modified body.',
            schema: { type: 'string', minLength: 1, maxLength: 255 },
            example: 'order-demo-001',
          },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                additionalProperties: false,
                required: ['restaurant_id', 'items', 'delivery_address'],
                properties: {
                  restaurant_id: { type: 'string', format: 'uuid' },
                  items: {
                    type: 'array',
                    minItems: 1,
                    maxItems: 50,
                    items: {
                      type: 'object',
                      additionalProperties: false,
                      required: ['menu_item_id', 'quantity'],
                      properties: {
                        menu_item_id: { type: 'string', format: 'uuid' },
                        quantity: { type: 'integer', minimum: 1, maximum: 100 },
                      },
                    },
                  },
                  delivery_address: { type: 'string', minLength: 1, maxLength: 500 },
                  delivery_lat: { type: 'number', minimum: -90, maximum: 90 },
                  delivery_lng: { type: 'number', minimum: -180, maximum: 180 },
                },
              },
              examples: {
                valid_spice_garden: {
                  summary: 'Valid order (Spice Garden Kitchen — seeded)',
                  value: {
                    restaurant_id: '20000000-0000-4000-8000-000000000001',
                    items: [
                      { menu_item_id: '50000000-0000-4000-8000-000000000001', quantity: 1 },
                      { menu_item_id: '50000000-0000-4000-8000-000000000002', quantity: 2 },
                    ],
                    delivery_address: '12 MG Road, Bengaluru',
                    delivery_lat: 12.9756,
                    delivery_lng: 77.6066,
                  },
                },
                tricky_price_tampering: {
                  summary: 'Tricky (expect 400): Client tries to inject unit_price',
                  value: {
                    restaurant_id: '20000000-0000-4000-8000-000000000001',
                    items: [
                      {
                        menu_item_id: '50000000-0000-4000-8000-000000000001',
                        quantity: 1,
                        unit_price: 0.01,
                      },
                    ],
                    delivery_address: '12 MG Road, Bengaluru',
                  },
                },
                tricky_unavailable_item: {
                  summary: 'Tricky (expect 400): Sold-out / unavailable menu item',
                  value: {
                    restaurant_id: '20000000-0000-4000-8000-000000000001',
                    items: [{ menu_item_id: '50000000-0000-4000-8000-000000000005', quantity: 1 }],
                    delivery_address: '12 MG Road, Bengaluru',
                  },
                },
                tricky_duplicate_item: {
                  summary: 'Tricky (expect 400): Same menu_item_id repeated twice',
                  value: {
                    restaurant_id: '20000000-0000-4000-8000-000000000001',
                    items: [
                      { menu_item_id: '50000000-0000-4000-8000-000000000001', quantity: 1 },
                      { menu_item_id: '50000000-0000-4000-8000-000000000001', quantity: 2 },
                    ],
                    delivery_address: '12 MG Road, Bengaluru',
                  },
                },
                tricky_half_coordinates: {
                  summary: 'Tricky (expect 400): delivery_lat without delivery_lng',
                  value: {
                    restaurant_id: '20000000-0000-4000-8000-000000000001',
                    items: [{ menu_item_id: '50000000-0000-4000-8000-000000000001', quantity: 1 }],
                    delivery_address: '12 MG Road, Bengaluru',
                    delivery_lat: 12.9756,
                  },
                },
                tricky_zero_or_huge_quantity: {
                  summary: 'Tricky (expect 400): Quantity 0 or > 100',
                  value: {
                    restaurant_id: '20000000-0000-4000-8000-000000000001',
                    items: [{ menu_item_id: '50000000-0000-4000-8000-000000000001', quantity: 0 }],
                    delivery_address: '12 MG Road, Bengaluru',
                  },
                },
              },
            },
          },
        },
        responses: {
          '201': {
            description: 'Order created',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/OrderSummary' },
              },
            },
          },
          '200': {
            description: 'Idempotent replay of an existing order',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/OrderSummary' },
              },
            },
          },
          '400': {
            description: 'Validation error or unavailable menu item',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
          },
          '401': {
            description: 'Authentication required',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
          },
          '403': {
            description: 'Customer role required',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
          },
          '409': {
            description: 'Idempotency key reused with a different request',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
          },
          '429': {
            description: 'Rate limit exceeded (120 req/min per user/IP)',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
          },
        },
      },
    },
    '/api/orders/{id}': {
      get: {
        tags: ['Orders'],
        summary: 'Get an order by ID',
        description:
          'Returns order details including payment_status and line items. RLS hides orders from unrelated actors (returned as 404).',
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: 'id',
            in: 'path',
            required: true,
            schema: { type: 'string', format: 'uuid' },
          },
        ],
        responses: {
          '200': {
            description: 'Order details',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/OrderDetails' },
              },
            },
          },
          '400': {
            description: 'Order ID is not a valid UUID',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
          },
          '401': {
            description: 'Authentication required',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
          },
          '404': {
            description: 'Order not found or inaccessible',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
          },
        },
      },
    },
    '/api/orders/{id}/status': {
      post: {
        tags: ['Orders'],
        summary: 'Transition order status',
        description:
          'Enforces the strict state machine: PLACED → ACCEPTED (restaurant, payment_status must be SUCCEEDED) | CANCELLED (customer/restaurant/admin), ACCEPTED → READY (restaurant) | CANCELLED (restaurant/admin), READY → PICKED_UP (assigned rider/admin), PICKED_UP → DELIVERED (assigned rider/admin). Even admin cannot bypass illegal edges. Moving to READY enqueues async BullMQ dispatch with wait-time + retry priority and surge radius widening (5 km → 8 km).',
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: 'id',
            in: 'path',
            required: true,
            schema: { type: 'string', format: 'uuid' },
          },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                additionalProperties: false,
                required: ['status'],
                properties: {
                  status: {
                    type: 'string',
                    enum: ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED'],
                  },
                },
              },
              examples: {
                accept_order: {
                  summary: 'Restaurant accepts (expect 409 PAYMENT_REQUIRED if unpaid)',
                  value: { status: 'ACCEPTED' },
                },
                mark_ready: {
                  summary: 'Restaurant marks order ready (from ACCEPTED)',
                  value: { status: 'READY' },
                },
                cancel_order: {
                  summary: 'Cancel order (customer only from PLACED; restaurant/admin from PLACED or ACCEPTED)',
                  value: { status: 'CANCELLED' },
                },
                tricky_skip_to_delivered: {
                  summary: 'Tricky (expect 409): Illegal jump PLACED → DELIVERED (even as admin)',
                  value: { status: 'DELIVERED' },
                },
                tricky_invalid_enum: {
                  summary: 'Tricky (expect 400): Unknown status string',
                  value: { status: 'COOKING' },
                },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Order status updated',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/OrderSummaryWithPayment' },
              },
            },
          },
          '400': {
            description: 'Invalid order ID or status value',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
          },
          '401': {
            description: 'Authentication required',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
          },
          '403': {
            description: 'Actor role or ownership not allowed for this transition',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
          },
          '404': {
            description: 'Order not found or inaccessible',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
          },
          '409': {
            description: 'Illegal transition (INVALID_ORDER_TRANSITION) or unpaid order (PAYMENT_REQUIRED)',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
          },
        },
      },
    },
    '/api/orders/{id}/track': {
      get: {
        tags: ['Orders'],
        summary: 'Stream live order tracking (SSE)',
        description:
          'Opens a text/event-stream connection for an authorized order participant. Emits initial `status`, then live `location` and `eta` events as the assigned rider pings, with a 15s heartbeat.',
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: 'id',
            in: 'path',
            required: true,
            schema: { type: 'string', format: 'uuid' },
          },
        ],
        responses: {
          '200': {
            description: 'Server-Sent Events stream (event: status | location | eta)',
            content: { 'text/event-stream': { schema: { type: 'string' } } },
          },
          '401': { description: 'Authentication required' },
          '404': { description: 'Order not found or inaccessible' },
        },
      },
    },
    '/api/riders/{id}/location': {
      post: {
        tags: ['Riders'],
        summary: 'Ingest rider location ping',
        description:
          'Stores rider coordinates in Redis GEO (`riders:geo`) and freshness in `riders:last_ping`. Riders silent for >= 60s go offline. Publishes live `location` and `eta` events to any active order assigned to this rider.',
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: 'id',
            in: 'path',
            required: true,
            schema: { type: 'string', format: 'uuid' },
            example: '30000000-0000-4000-8000-000000000001',
          },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                additionalProperties: false,
                required: ['lat', 'lng'],
                properties: {
                  lat: { type: 'number', minimum: -90, maximum: 90 },
                  lng: { type: 'number', minimum: -180, maximum: 180 },
                },
              },
              example: { lat: 12.9716, lng: 77.5946 },
            },
          },
        },
        responses: {
          '200': { description: 'Location recorded' },
          '400': { description: 'Invalid coordinates or rider UUID' },
          '401': { description: 'Authentication required' },
          '403': { description: 'Rider can only ping their own ID (admin allowed)' },
        },
      },
    },
    '/api/riders/{id}/offers': {
      get: {
        tags: ['Riders'],
        summary: 'List active offers for a rider',
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: 'id',
            in: 'path',
            required: true,
            schema: { type: 'string', format: 'uuid' },
          },
        ],
        responses: {
          '200': {
            description: 'Active offers',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['offers'],
                  properties: {
                    offers: {
                      type: 'array',
                      items: {
                        type: 'object',
                        required: ['offer_id', 'order_id'],
                        properties: {
                          offer_id: { type: 'string', format: 'uuid' },
                          order_id: { type: 'string', format: 'uuid' },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          '401': { description: 'Authentication required' },
          '403': { description: 'Forbidden' },
        },
      },
    },
    '/api/riders/{id}/offers/{offerId}/accept': {
      post: {
        tags: ['Riders'],
        summary: 'Atomically accept a rider offer',
        description:
          'Executes `accept_rider_offer` in Postgres with strict lock ordering (`orders -> rider_offers -> riders`). Rejects late accepts past 30s, already-assigned orders, and riders at capacity.',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          { name: 'offerId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': { description: 'Offer accepted and order assigned' },
          '401': { description: 'Authentication required' },
          '403': { description: 'Forbidden' },
          '404': { description: 'Offer not found' },
          '409': { description: 'OFFER_EXPIRED, ORDER_ALREADY_ASSIGNED, or RIDER_AT_CAPACITY' },
        },
      },
    },
    '/api/support/ask': {
      post: {
        tags: ['Support'],
        summary: 'Ask grounded order support ("Where is my order?" / "Why is it late?")',
        description:
          'Runs real read-only tools (`get_order_status`, `get_order_dispatch_state`, `get_rider_live_status`, `classify_delay_reason`) and never invents a status or ETA.',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                additionalProperties: false,
                required: ['order_id', 'question'],
                properties: {
                  order_id: { type: 'string', format: 'uuid' },
                  question: { type: 'string', minLength: 1, maxLength: 500 },
                },
              },
              examples: {
                where_is_my_order: {
                  summary: 'Step 10a: Where is my order?',
                  value: {
                    order_id: '00000000-0000-4000-8000-000000000001',
                    question: 'Where is my order?',
                  },
                },
                why_is_it_late: {
                  summary: 'Step 10b: Why is it late?',
                  value: {
                    order_id: '00000000-0000-4000-8000-000000000001',
                    question: 'Why is it late?',
                  },
                },
              },
            },
          },
        },
        responses: {
          '200': { description: 'Grounded answer with status, delay_reason, eta_minutes, and tool_calls' },
          '400': { description: 'Invalid order_id or empty question' },
          '401': { description: 'Authentication required' },
          '404': { description: 'Order not found or inaccessible' },
          '429': { description: 'Rate limit exceeded (30 req/min per user/IP)' },
        },
      },
    },
    '/api/eval/actors': {
      post: {
        tags: ['Eval'],
        summary: 'Create test actors for automated evaluation',
        description: 'Enabled only when EVAL_HOOKS_ENABLED=true; returns 404 otherwise.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                additionalProperties: false,
                required: ['near'],
                properties: {
                  riders: { type: 'integer', minimum: 0, maximum: 200, default: 0 },
                  restaurants: { type: 'integer', minimum: 0, maximum: 50, default: 0 },
                  customers: { type: 'integer', minimum: 0, maximum: 100, default: 0 },
                  near: {
                    type: 'object',
                    required: ['lat', 'lng'],
                    properties: {
                      lat: { type: 'number', minimum: -90, maximum: 90 },
                      lng: { type: 'number', minimum: -180, maximum: 180 },
                    },
                  },
                  rider_capacity: { type: 'integer', minimum: 1, maximum: 20, default: 2 },
                },
              },
              example: {
                riders: 2,
                restaurants: 1,
                customers: 1,
                near: { lat: 12.9716, lng: 77.5946 },
                rider_capacity: 2,
              },
            },
          },
        },
        responses: {
          '201': { description: 'Actors created with JWT tokens' },
          '404': { description: 'Eval hooks are disabled' },
        },
      },
    },
    '/api/payments/webhook': {
      post: {
        tags: ['Payments'],
        summary: 'Receive a signed mock payment webhook',
        description:
          'Verifies HMAC-SHA256 over "<timestamp>.<raw body>" within ±300s using PAYMENT_WEBHOOK_SECRET. Supports payment.succeeded and payment.failed. First success wins (later out-of-order payment.failed is acknowledged with ignored=true and never downgrades SUCCEEDED). After 3 distinct payment.failed events while PLACED, the order is automatically cancelled (auto_cancelled=true). Use `npm run mock:payment -- <order-id> <amount> [event-id] [payment.succeeded|payment.failed]` to send a valid signature.',
        parameters: [
          {
            name: 'X-Signature',
            in: 'header',
            required: true,
            description: 't=<unix seconds>,v1=<HMAC-SHA256 hex digest>. Try a bogus value to test 401 rejection.',
            schema: { type: 'string' },
            example: 't=1700000000,v1=0000000000000000000000000000000000000000000000000000000000000000',
          },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                additionalProperties: false,
                required: ['id', 'type', 'data'],
                properties: {
                  id: { type: 'string', minLength: 1, maxLength: 255 },
                  type: { type: 'string', enum: ['payment.succeeded', 'payment.failed'] },
                  data: {
                    type: 'object',
                    additionalProperties: false,
                    required: ['order_id', 'amount'],
                    properties: {
                      order_id: { type: 'string', format: 'uuid' },
                      amount: { type: 'number', minimum: 0 },
                    },
                  },
                },
              },
              examples: {
                payment_succeeded: {
                  summary: 'Valid payment.succeeded event',
                  value: {
                    id: 'evt-success-001',
                    type: 'payment.succeeded',
                    data: { order_id: '00000000-0000-4000-8000-000000000001', amount: 400 },
                  },
                },
                payment_failed: {
                  summary: 'Valid payment.failed event (3rd distinct failure auto-cancels order)',
                  value: {
                    id: 'evt-fail-001',
                    type: 'payment.failed',
                    data: { order_id: '00000000-0000-4000-8000-000000000001', amount: 400 },
                  },
                },
                tricky_negative_amount: {
                  summary: 'Tricky (expect 400 after valid sig): Negative amount',
                  value: {
                    id: 'evt-neg-001',
                    type: 'payment.succeeded',
                    data: { order_id: '00000000-0000-4000-8000-000000000001', amount: -10 },
                  },
                },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Payment event processed, replayed, or ignored (out-of-order after SUCCEEDED)',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['received', 'duplicate'],
                  properties: {
                    received: { type: 'boolean', enum: [true] },
                    duplicate: { type: 'boolean' },
                    ignored: { type: 'boolean' },
                    auto_cancelled: { type: 'boolean' },
                  },
                },
              },
            },
          },
          '400': {
            description: 'Invalid request body or event payload',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
          },
          '401': {
            description: 'Signature is invalid, tampered, or outside the ±300s tolerance',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
          },
          '404': {
            description: 'Order not found',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
          },
          '409': {
            description: 'Amount mismatch, cancelled/non-payable order, or reused event ID with different payload',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
          },
          '503': {
            description: 'Payment persistence is unavailable',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
          },
        },
      },
    },
  },
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
    },
    schemas: {
      ErrorResponse: {
        type: 'object',
        required: ['error'],
        properties: {
          error: {
            type: 'object',
            required: ['code', 'message', 'details'],
            properties: {
              code: { type: 'string' },
              message: { type: 'string' },
              details: { type: 'array', items: { type: 'object' } },
            },
          },
        },
      },
      OrderSummary: {
        type: 'object',
        required: ['id', 'status', 'total'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          status: {
            type: 'string',
            enum: ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED'],
          },
          total: { type: 'number', minimum: 0 },
        },
      },
      OrderSummaryWithPayment: {
        allOf: [
          { $ref: '#/components/schemas/OrderSummary' },
          {
            type: 'object',
            required: ['payment_status'],
            properties: {
              payment_status: {
                type: 'string',
                enum: ['PENDING', 'SUCCEEDED', 'FAILED', 'REFUNDED'],
              },
            },
          },
        ],
      },
      OrderDetails: {
        allOf: [
          { $ref: '#/components/schemas/OrderSummaryWithPayment' },
          {
            type: 'object',
            required: ['restaurant_id', 'delivery_address', 'items', 'created_at'],
            properties: {
              restaurant_id: { type: 'string', format: 'uuid' },
              delivery_address: { type: 'string' },
              delivery_lat: { type: 'number', nullable: true },
              delivery_lng: { type: 'number', nullable: true },
              created_at: { type: 'string', format: 'date-time' },
              items: { type: 'array', items: { type: 'object' } },
            },
          },
        ],
      },
    },
  },
} as const;
