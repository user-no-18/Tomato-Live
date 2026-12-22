export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'Tomato API',
    version: '1.0.0',
  },
  paths: {
    '/api/orders': {
      post: {
        summary: 'Create an order',
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: 'Idempotency-Key',
            in: 'header',
            required: true,
            schema: { type: 'string', minLength: 1, maxLength: 255 },
          },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['restaurant_id', 'items', 'delivery_address'],
                properties: {
                  restaurant_id: { type: 'string', format: 'uuid' },
                  items: {
                    type: 'array',
                    minItems: 1,
                    maxItems: 50,
                    items: {
                      type: 'object',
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
          '400': { description: 'Invalid request or unavailable menu item' },
          '401': { description: 'Authentication required' },
          '403': { description: 'Customer role required' },
          '409': { description: 'Idempotency key reused with a different request' },
        },
      },
    },
    '/api/orders/{id}': {
      get: {
        summary: 'Get an order',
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
          '401': { description: 'Authentication required' },
          '404': { description: 'Order not found or inaccessible' },
        },
      },
    },
    '/api/payments/webhook': {
      post: {
        summary: 'Receive a signed mock payment success event',
        parameters: [
          {
            name: 'X-Signature',
            in: 'header',
            required: true,
            description: 't=<unix seconds>,v1=<HMAC-SHA256 hex digest>',
            schema: { type: 'string' },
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
                  type: { type: 'string', enum: ['payment.succeeded'] },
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
            },
          },
        },
        responses: {
          '200': {
            description: 'Payment event processed or already processed',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['received', 'duplicate'],
                  properties: {
                    received: { type: 'boolean', enum: [true] },
                    duplicate: { type: 'boolean' },
                  },
                },
              },
            },
          },
          '400': { description: 'Invalid request body or event payload' },
          '401': { description: 'Signature is invalid or outside the timestamp tolerance' },
          '404': { description: 'Order not found' },
          '409': { description: 'Amount or payment event conflicts with the order' },
          '503': { description: 'Payment persistence is unavailable' },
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
      OrderSummary: {
        type: 'object',
        required: ['id', 'status', 'total'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          status: { type: 'string', enum: ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED'] },
          total: { type: 'number', minimum: 0 },
        },
      },
      OrderDetails: {
        allOf: [
          { $ref: '#/components/schemas/OrderSummary' },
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
