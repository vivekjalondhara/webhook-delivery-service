// ** Models **
import type { Endpoint } from '@/db/models/endpoint.model';
import type { EndpointSecret } from '@/db/models/endpoint-secret.model';

// ** Types **
import type { EndpointDto, NewSecretDto } from '@/types/endpoint.types';

// Secrets appear as metadata only: the value is shown once, by presentNewSecret.
export const presentEndpoint = (endpoint: Endpoint): EndpointDto => {
  return {
    id: endpoint.id,
    url: endpoint.url,
    description: endpoint.description,
    status: endpoint.status,
    health: {
      consecutive_failures: endpoint.consecutive_failures,
      failing_since: endpoint.failing_since ? endpoint.failing_since.toISOString() : null,
      circuit_open_until: endpoint.circuit_open_until ? endpoint.circuit_open_until.toISOString() : null,
      disabled_reason: endpoint.disabled_reason,
    },
    event_types: (endpoint.event_types ?? []).map((row) => row.event_type_name).sort(),
    secrets: (endpoint.secrets ?? [])
      .map((secret) => ({
        id: secret.id,
        status: secret.expires_at ? ('retiring' as const) : ('active' as const),
        created_at: secret.created_at.toISOString(),
        expires_at: secret.expires_at ? secret.expires_at.toISOString() : null,
      }))
      .sort((a, b) => b.created_at.localeCompare(a.created_at)),
    created_at: endpoint.created_at.toISOString(),
    updated_at: endpoint.updated_at.toISOString(),
  };
};

// The only place a secret's value leaves the API: right after create or rotate.
export const presentNewSecret = (params: { record: EndpointSecret; secret: string }): NewSecretDto => {
  const { record, secret } = params;
  return { id: record.id, secret, created_at: record.created_at.toISOString() };
};
