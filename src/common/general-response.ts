// ** Core **
import type { Response } from 'express';

// ** Types **
import type { ApiResponse, ResponseType } from '@/types/http.types';

// Every API answer has the same shape: { data, message, toast, responseType }.
export const generalResponse = <T>(params: {
  res: Response;
  data: T;
  message?: string;
  responseType?: ResponseType;
  toast?: boolean;
  statusCode?: number;
}): Response => {
  const { res, data, message = '', responseType = 'success', toast = false, statusCode = 200 } = params;
  const body: ApiResponse<T> = { data, message, toast, responseType };
  return res.status(statusCode).json(body);
};
