// ** Packages **
import 'express-session';

// What we keep in a login session (stored in Redis).
declare module 'express-session' {
  interface SessionData {
    userId: string;
  }
}
