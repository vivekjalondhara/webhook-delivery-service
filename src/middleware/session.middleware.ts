// ** Packages **
import session from 'express-session';
import { RedisStore } from 'connect-redis';

// ** Config **
import { env } from '@/config/env';

// ** Common **
import { redis } from '@/common/redis';

export const SESSION_COOKIE = 'sid';

// Session data lives in Redis; the browser only holds a signed, random session id.
export const sessionMiddleware = session({
  name: SESSION_COOKIE,
  secret: env.sessionSecret,
  store: new RedisStore({ client: redis, prefix: 'session:' }),
  resave: false,
  saveUninitialized: false, // no cookie until the user logs in
  cookie: {
    httpOnly: true, // page scripts cannot read it
    sameSite: 'strict', // not sent on requests from other sites (CSRF protection)
    secure: env.nodeEnv === 'production', // HTTPS only in production
    maxAge: env.sessionTtlHours * 60 * 60 * 1000,
  },
});
