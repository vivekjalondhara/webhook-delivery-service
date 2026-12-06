// ** Core **
import type { NextFunction, Request, Response } from 'express';

// ** Common **
import { generalResponse } from '@/common/general-response';
import { logError, logger } from '@/common/logger';

// ** Constants **
import { AUTH_MESSAGES } from '@/modules/auth/constants/auth.constant';

// ** Middleware **
import { SESSION_COOKIE } from '@/middleware/session.middleware';

// ** Services **
import { loginUser } from '@/modules/auth/services/login.service';
import { registerUser } from '@/modules/auth/services/register.service';

// ** Presenters **
import { presentUser } from '@/modules/auth/user.presenter';

// ** Types **
import type { LoginInput, RegisterInput } from '@/types/auth.types';

// express-session uses callbacks; these turn them into promises so they work with try/catch.
const regenerateSession = (req: Request) =>
  new Promise<void>((resolve, reject) => req.session.regenerate((error) => (error ? reject(error) : resolve())));
const saveSession = (req: Request) =>
  new Promise<void>((resolve, reject) => req.session.save((error) => (error ? reject(error) : resolve())));
const destroySession = (req: Request) =>
  new Promise<void>((resolve, reject) => req.session.destroy((error) => (error ? reject(error) : resolve())));

export const registerController = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const input = req.body as RegisterInput; // checked by registerSchema

    const user = await registerUser(input);

    const responseData = presentUser(user);
    const message = AUTH_MESSAGES.SUCCESS.REGISTERED;
    return generalResponse({ res, data: responseData, message, responseType: 'success', toast: true, statusCode: 201 });
  } catch (error) {
    logError({ message: 'Register request failed', error });
    return next(error);
  }
};

export const loginController = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const input = req.body as LoginInput; // checked by loginSchema

    const user = await loginUser(input);

    // New session id on login, so an id set before login (session fixation) is useless.
    await regenerateSession(req);
    req.session.userId = user.id;
    await saveSession(req);

    const responseData = presentUser(user);
    const message = AUTH_MESSAGES.SUCCESS.LOGGED_IN;
    return generalResponse({ res, data: responseData, message, responseType: 'success', toast: true, statusCode: 200 });
  } catch (error) {
    logError({ message: 'Login request failed', error });
    return next(error);
  }
};

export const logoutController = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { userId } = req.session;
    await destroySession(req);
    res.clearCookie(SESSION_COOKIE);

    if (userId) logger.info('User logged out', { userId });

    const responseData = null;
    const message = AUTH_MESSAGES.SUCCESS.LOGGED_OUT;
    return generalResponse({ res, data: responseData, message, responseType: 'success', toast: true, statusCode: 200 });
  } catch (error) {
    logError({ message: 'Logout failed', error });
    return next(error);
  }
};

// requireUser already loaded the user, so no second database query.
export const meController = (req: Request, res: Response, next: NextFunction) => {
  try {
    const responseData = presentUser(req.user);
    const message = AUTH_MESSAGES.SUCCESS.CURRENT_USER;
    return generalResponse({
      res,
      data: responseData,
      message,
      responseType: 'success',
      toast: false,
      statusCode: 200,
    });
  } catch (error) {
    logError({ message: 'Loading current user failed', error });
    return next(error);
  }
};
