// ** Core **
import express from 'express';

// ** Packages **
import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { ExpressAdapter } from '@bull-board/express';
import { Queue } from 'bullmq';

// ** Config **
import { env } from '@/config/env';

// ** Queue **
import { producerConnection } from '@/queue/connection/redis.connection';
import { LOAD_TEST_QUEUE, QUEUE_NAMES } from '@/queue/registry/queue.registry';

// Queue dashboard (Bull Board), development only: it has no login and can retry or delete jobs.
// Completed and failed jobs are removed at once (removeOnComplete/removeOnFail), so it shows waiting,
// active and delayed jobs; the outcome of each delivery is in Postgres (deliveries table).
if (env.nodeEnv === 'production') throw new Error('The queue dashboard is for development only');

const port = Number(process.env.QUEUE_DASHBOARD_PORT || 3001);
// 127.0.0.1 when run with npm; Compose sets 0.0.0.0 and publishes the port on 127.0.0.1 only.
const host = process.env.QUEUE_DASHBOARD_HOST || '127.0.0.1';

const queues = [...QUEUE_NAMES, LOAD_TEST_QUEUE].map(
  (name) => new BullMQAdapter(new Queue(name, { connection: producerConnection(), prefix: env.queuePrefix })),
);
const serverAdapter = new ExpressAdapter();
serverAdapter.setBasePath('/');
createBullBoard({ queues, serverAdapter });

const app = express();
app.use('/', serverAdapter.getRouter() as express.Router); // bull-board types it as any
app.listen(port, host, () => console.log(`Queue dashboard listening on http://${host}:${port}`));
