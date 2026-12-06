import type { DiagnosisCategory } from '@/types/diagnosis.types';

export const ACTION_IDS = [
  'CHECK_RECEIVER_LOGS',
  'CHECK_RECEIVER_LATENCY',
  'ACKNOWLEDGE_REQUEST_QUICKLY',
  'PROCESS_EVENT_ASYNCHRONOUSLY',
  'CHECK_TLS_CERTIFICATE',
  'CHECK_SIGNATURE_CONFIGURATION',
  'CHECK_DNS_CONFIGURATION',
  'CHECK_ENDPOINT_PATH',
  'CHECK_RATE_LIMIT',
  'CHECK_REQUEST_SCHEMA',
  'CHECK_NETWORK_CONFIGURATION',
] as const;

export type DiagnosisActionId = (typeof ACTION_IDS)[number];

export const ACTION_CATALOG: Record<DiagnosisActionId, string> = {
  CHECK_RECEIVER_LOGS: 'Review your receiver application logs for errors.',
  CHECK_RECEIVER_LATENCY: 'Check the response time of your webhook receiver.',
  ACKNOWLEDGE_REQUEST_QUICKLY: 'Return a successful response after securely accepting the event.',
  PROCESS_EVENT_ASYNCHRONOUSLY: 'Process time-consuming operations asynchronously.',
  CHECK_TLS_CERTIFICATE: 'Check certificate validity and the certificate chain.',
  CHECK_SIGNATURE_CONFIGURATION: 'Verify that your signing configuration matches the documented requirements.',
  CHECK_DNS_CONFIGURATION: 'Verify the public DNS configuration of your endpoint.',
  CHECK_ENDPOINT_PATH: 'Check that the endpoint URL path accepts POST requests.',
  CHECK_RATE_LIMIT: 'Review the rate limit applied to webhook requests.',
  CHECK_REQUEST_SCHEMA: 'Check that your handler accepts the event type and request fields.',
  CHECK_NETWORK_CONFIGURATION: 'Review network connectivity and firewall logs for blocked requests.',
};

export const ACTIONS_BY_CATEGORY: Record<DiagnosisCategory, DiagnosisActionId[]> = {
  healthy: [],
  no_data: ['CHECK_REQUEST_SCHEMA'],
  unreachable: ['CHECK_NETWORK_CONFIGURATION', 'CHECK_RECEIVER_LOGS'],
  dns: ['CHECK_DNS_CONFIGURATION'],
  tls: ['CHECK_TLS_CERTIFICATE'],
  timeout: ['CHECK_RECEIVER_LATENCY', 'ACKNOWLEDGE_REQUEST_QUICKLY', 'PROCESS_EVENT_ASYNCHRONOUSLY'],
  server_error: ['CHECK_RECEIVER_LOGS'],
  auth_rejected: ['CHECK_SIGNATURE_CONFIGURATION'],
  firewall: ['CHECK_NETWORK_CONFIGURATION'],
  not_found: ['CHECK_ENDPOINT_PATH'],
  gone: ['CHECK_ENDPOINT_PATH'],
  rate_limited: ['CHECK_RATE_LIMIT'],
  payload_rejected: ['CHECK_REQUEST_SCHEMA'],
  redirect: ['CHECK_ENDPOINT_PATH'],
  blocked_internal: ['CHECK_DNS_CONFIGURATION'],
  intermittent: ['CHECK_RECEIVER_LOGS', 'CHECK_RECEIVER_LATENCY'],
  unknown: ['CHECK_RECEIVER_LOGS'],
};

export const actionsFor = (ids: DiagnosisActionId[]): string[] => ids.map((id) => ACTION_CATALOG[id]);
