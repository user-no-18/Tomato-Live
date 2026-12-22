import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import * as swaggerUi from 'swagger-ui-express';
import errorHandler from './middleware/errorHandler.js';
import { createOrdersController } from './orders/orders.controller.js';
import { createOrdersRepository } from './orders/orders.repository.js';
import { createOrdersRouter } from './orders/orders.routes.js';
import { createOrdersService } from './orders/orders.service.js';
import { createPaymentsController } from './payments/payments.controller.js';
import { createPaymentsRepository } from './payments/payments.repository.js';
import { createPaymentsRouter } from './payments/payments.routes.js';
import { createPaymentsService } from './payments/payments.service.js';
import { openApiSpec } from './openapi.js';

const app = express();
const repositoryForToken = createOrdersRepository();
const createService = (accessToken: string) =>
  createOrdersService(repositoryForToken(accessToken));
const ordersController = createOrdersController(createService);
const paymentsService = createPaymentsService(createPaymentsRepository());
const paymentsController = createPaymentsController(paymentsService);

app.use(helmet());
app.use('/api/payments', createPaymentsRouter(paymentsController));
app.use(express.json({ limit: '256kb' }));
app.use('/api/orders', createOrdersRouter(ordersController));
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

export default app;
