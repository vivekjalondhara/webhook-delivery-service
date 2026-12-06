// ** Types **
import type { components } from '@/generated/openapi';

// API
export type CreateEndpointInput = components['schemas']['CreateEndpointRequest'];
export type UpdateEndpointInput = components['schemas']['UpdateEndpointRequest'];
export type RotateSecretInput = components['schemas']['RotateSecretRequest'];
export type EndpointDto = components['schemas']['Endpoint'];
export type NewSecretDto = components['schemas']['NewSecret'];
