// ** Core **
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import express from 'express';

// ** Packages **
import cors from 'cors';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import YAML from 'yaml';

// ** Config **
import { env } from './config/env';

// ** Middleware **
import { errorMiddleware } from './middleware/error.middleware';
import { notFoundMiddleware } from './middleware/not-found.middleware';
import { apiRateLimit } from './middleware/rate-limit.middleware';
import { requestIdMiddleware } from './middleware/request-id.middleware';
import { requestLoggerMiddleware } from './middleware/request-logger.middleware';
import { sessionMiddleware } from './middleware/session.middleware';

// ** Routes **
import { authRouter } from './modules/auth/routes';
import { adminEventTypesRouter, eventTypesRouter } from './modules/event-types/routes';
import { deliveriesRouter } from './modules/deliveries/routes';
import { endpointsRouter } from './modules/endpoints/routes';
import { eventsRouter } from './modules/events/routes';
import { healthRouter } from './modules/health/health.routes';
import { notificationsRouter } from './modules/notifications/routes';
import { loadTestsRouter } from './modules/load-tests/routes';

const swaggerDocument = YAML.parse(readFileSync(join(__dirname, '../openapi/openapi.yaml'), 'utf8')) as Record<
  string,
  unknown
>;

export const createApp = () => {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', env.trustProxy);

  app.use(requestIdMiddleware); // first, so every log line has the request id
  app.use(helmet());
  // API answers carry private data (a new signing secret is returned once): no browser or proxy may cache them.
  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  if (env.corsOrigin) {
    app.use(cors({ origin: (origin, callback) => callback(null, origin === env.corsOrigin) }));
  }
  app.use(requestLoggerMiddleware);
  app.use(apiRateLimit);
  app.use(express.json({ limit: '1mb' }));
  app.use(sessionMiddleware);

  app.use('/api/health', healthRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/event-types', eventTypesRouter);
  app.use('/api/admin/event-types', adminEventTypesRouter);
  app.use('/api/endpoints', endpointsRouter);
  app.use('/api/events', eventsRouter);
  app.use('/api/internal/load-tests', loadTestsRouter);
  app.use('/api/deliveries', deliveriesRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use(
    '/api/docs',
    helmet.contentSecurityPolicy({
      directives: {
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
      },
    }),
    swaggerUi.serve,
    swaggerUi.setup(swaggerDocument),
  );

  app.use(notFoundMiddleware);
  app.use(errorMiddleware); // last: every error ends up here
  return app;
};
