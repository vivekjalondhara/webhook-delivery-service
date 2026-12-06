// ** Packages **
import 'reflect-metadata';
import { Sequelize } from 'sequelize-typescript';

// ** Config **
import { env } from '@/config/env';

// ** Models **
import { models } from './models';

// Times are stored and read as UTC (Sequelize's default timezone, "+00:00").
export const sequelize = new Sequelize(env.databaseUrl, {
  dialect: 'postgres',
  models,
  logging: false,
  define: { underscored: true }, // every table: snake_case columns and foreign keys
  pool: {
    max: env.dbPoolMax,
    min: 0,
    acquire: 10_000, // waiting longer for a free connection fails the request (503) instead of hanging
    idle: 10_000,
  },
  dialectOptions: {
    // Shows which process holds a connection in pg_stat_activity: api, worker...
    application_name: process.env.SERVICE_NAME || 'api',
    connectionTimeoutMillis: 5_000,
    statement_timeout: env.dbStatementTimeoutMs,
    ...(env.databaseSsl ? { ssl: { require: true, rejectUnauthorized: true } } : {}),
  },
});
