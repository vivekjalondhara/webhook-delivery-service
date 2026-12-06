// ** Models **
import type { User } from '@/db/models/user.model';

// Who is calling: the only source of user_id and admin rights (never the request body).
export interface TokenData {
  userId: string;
  isAdmin: boolean;
}

// Fields our middleware adds to every Express request.
declare module 'express-serve-static-core' {
  interface Request {
    requestId: string; // set by requestIdMiddleware
    tokenData: TokenData; // set by requireUser; only on routes that use it
    user: User; // the logged-in user, loaded by requireUser
  }
}
