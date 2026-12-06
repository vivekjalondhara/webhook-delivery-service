// ** Core **
import type { NextFunction, Request, Response } from 'express';

// ** Common **
import { generalResponse } from '@/common/general-response';
import { logError } from '@/common/logger';

// ** Constants **
import { ENDPOINT_MESSAGES } from '@/modules/endpoints/constants/endpoint.constant';

// ** Services **
import {
  createEndpoint,
  deleteEndpoint,
  getEndpoint,
  listEndpoints,
  rotateSecret,
  updateEndpoint,
} from '@/modules/endpoints/services';

// ** Presenters **
import { presentEndpoint, presentNewSecret } from '@/modules/endpoints/endpoint.presenter';

// ** Types **
import type { CreateEndpointInput, RotateSecretInput, UpdateEndpointInput } from '@/types/endpoint.types';

// userId always comes from req.tokenData (set by requireUser), never from the request body.

export const listEndpointsController = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { userId } = req.tokenData;

    const endpoints = await listEndpoints(userId);

    const responseData = endpoints.map(presentEndpoint);
    const message = ENDPOINT_MESSAGES.SUCCESS.LISTED;
    return generalResponse({
      res,
      data: responseData,
      message,
      responseType: 'success',
      toast: false,
      statusCode: 200,
    });
  } catch (error) {
    logError({ message: 'List endpoints request failed', error });
    return next(error);
  }
};

export const getEndpointController = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { userId } = req.tokenData;
    const { id: endpointId } = req.params;

    const endpoint = await getEndpoint({ userId, id: endpointId });

    const responseData = presentEndpoint(endpoint);
    const message = ENDPOINT_MESSAGES.SUCCESS.FETCHED;
    return generalResponse({
      res,
      data: responseData,
      message,
      responseType: 'success',
      toast: false,
      statusCode: 200,
    });
  } catch (error) {
    logError({ message: 'Get endpoint request failed', error });
    return next(error);
  }
};

export const createEndpointController = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { userId } = req.tokenData;
    const input = req.body as CreateEndpointInput; // checked by createEndpointSchema

    const { endpoint, secret } = await createEndpoint({ userId, input });

    const endpointData = presentEndpoint(endpoint);
    const responseData = { ...endpointData, secret };
    const message = ENDPOINT_MESSAGES.SUCCESS.CREATED;
    return generalResponse({ res, data: responseData, message, responseType: 'success', toast: true, statusCode: 201 });
  } catch (error) {
    logError({ message: 'Create endpoint request failed', error });
    return next(error);
  }
};

export const updateEndpointController = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { userId } = req.tokenData;
    const { id: endpointId } = req.params;
    const input = req.body as UpdateEndpointInput; // checked by updateEndpointSchema

    const endpoint = await updateEndpoint({ userId, id: endpointId, input });

    const responseData = presentEndpoint(endpoint);
    const message = ENDPOINT_MESSAGES.SUCCESS.UPDATED;
    return generalResponse({ res, data: responseData, message, responseType: 'success', toast: true, statusCode: 200 });
  } catch (error) {
    logError({ message: 'Update endpoint request failed', error });
    return next(error);
  }
};

export const deleteEndpointController = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { userId } = req.tokenData;
    const { id: endpointId } = req.params;

    await deleteEndpoint({ userId, id: endpointId });

    const responseData = null;
    const message = ENDPOINT_MESSAGES.SUCCESS.DELETED;
    return generalResponse({ res, data: responseData, message, responseType: 'success', toast: true, statusCode: 200 });
  } catch (error) {
    logError({ message: 'Delete endpoint request failed', error });
    return next(error);
  }
};

export const rotateSecretController = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { userId } = req.tokenData;
    const { id: endpointId } = req.params;
    const { grace_seconds: graceSeconds } = req.body as RotateSecretInput; // checked by rotateSecretSchema

    const { record, secret } = await rotateSecret({ userId, id: endpointId, graceSeconds });

    const responseData = presentNewSecret({ record, secret });
    const message = ENDPOINT_MESSAGES.SUCCESS.SECRET_ROTATED;
    return generalResponse({ res, data: responseData, message, responseType: 'success', toast: true, statusCode: 200 });
  } catch (error) {
    logError({ message: 'Rotate secret request failed', error });
    return next(error);
  }
};
