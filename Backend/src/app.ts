import 'dotenv/config';
import express, { type Express } from 'express';
import helmet from 'helmet';
import * as swaggerUi from 'swagger-ui-express';
import errorHandler from './middleware/errorHandler.js';
import { createRateLimiter } from './middleware/rateLimit.js';
import {
  createOrdersController,
  type OrderReadyHook,
} from './orders/orders.controller.js';
import { createOrdersRepository } from './orders/orders.repository.js';
import { createOrdersRouter } from './orders/orders.routes.js';
import { createOrdersService } from './orders/orders.service.js';
import { createPaymentsController } from './payments/payments.controller.js';
import { createPaymentsRepository } from './payments/payments.repository.js';
import { createPaymentsRouter } from './payments/payments.routes.js';
import { createPaymentsService } from './payments/payments.service.js';
import {
  createRidersController,
  type RiderLocationHook,
} from './riders/riders.controller.js';
import { createRidersRouter } from './riders/riders.routes.js';
import type { RidersService } from './riders/riders.service.js';
import type { SupabaseOfferRepository } from './dispatch/dispatch.repository.js';
import { createInMemoryTrackingBroadcaster } from './tracking/tracking.broadcaster.js';
import { createTrackingRouter } from './tracking/tracking.routes.js';
import type { TrackingBroadcaster } from './tracking/tracking.contracts.js';
import { createEvalRouter } from './eval/eval.routes.js';
import { createSupportTools } from './support/support.tools.js';
import { createSupportService } from './support/support.service.js';
import { createSupportRouter } from './support/support.routes.js';
import { openApiSpec } from './openapi.js';

export interface AppDependencies {
  ridersService?: RidersService;
  offerRepository?: SupabaseOfferRepository;
  onOrderReady?: OrderReadyHook;
  onLocationPing?: RiderLocationHook;
  trackingBroadcaster?: TrackingBroadcaster;
}

export function createApp(deps: AppDependencies = {}): Express {
  const app = express();
  const broadcaster = deps.trackingBroadcaster ?? createInMemoryTrackingBroadcaster();
  const repositoryForToken = createOrdersRepository();
  const createService = (accessToken: string) =>
    createOrdersService(repositoryForToken(accessToken));
  const ordersController = createOrdersController(
    createService,
    (orderId, accessToken) => {
      deps.onOrderReady?.(orderId, accessToken);
    },
    broadcaster,
  );
  const paymentsService = createPaymentsService(createPaymentsRepository());
  const paymentsController = createPaymentsController(paymentsService);

  app.use(helmet());
  // Raw body webhook must be mounted before express.json() so HMAC verifies exact bytes.
  app.use('/api/payments', createPaymentsRouter(paymentsController));
  app.use(express.json({ limit: '256kb' }));
  app.use(
    '/api/orders',
    createRateLimiter({ windowMs: 60_000, maxRequests: 120 }),
    createOrdersRouter(ordersController),
  );
  app.use('/api/orders', createTrackingRouter(createService, broadcaster));
  app.use('/api/eval', createEvalRouter());
  app.use(
    '/api/support',
    createRateLimiter({ windowMs: 60_000, maxRequests: 30 }),
    createSupportRouter(
      createSupportService(createSupportTools({ createOrdersService: createService })),
    ),
  );

  if (deps.ridersService) {
    const ridersController = createRidersController(
      deps.ridersService,
      deps.offerRepository,
      deps.onLocationPing,
    );
    app.use(
      '/api/riders',
      createRateLimiter({ windowMs: 60_000, maxRequests: 240 }),
      createRidersRouter(ridersController),
    );
  }

  app.get('/openapi.json', (req, res) => res.json(openApiSpec));
  app.use(
    '/docs',
    helmet.contentSecurityPolicy({
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        fontSrc: ["'self'", 'data:'],
        upgradeInsecureRequests: null,
      },
    }),
    swaggerUi.serve,
    swaggerUi.setup(openApiSpec),
  );
  app.use(errorHandler);

  return app;
}

const app = createApp();
export default app;
