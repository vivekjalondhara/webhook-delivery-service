// ** Database **
import { sequelize } from '@/db/sequelize';

// ** Models **
import { EndpointSecret } from '@/db/models/endpoint-secret.model';
import { EventType } from '@/db/models/event-type.model';
import { User } from '@/db/models/user.model';

// ** Services **
import {
  createEndpoint,
  deleteEndpoint,
  getEndpoint,
  listEndpoints,
  rotateSecret,
  updateEndpoint,
} from '@/modules/endpoints/services';

// The URL check needs DNS; it has its own unit tests.
jest.mock('@/utils/url-guard', () => ({ assertPublicUrl: async () => undefined }));

let ownerId: string;
let otherId: string;

beforeEach(async () => {
  await sequelize.truncate({ cascade: true, force: true }); // force: really empty paranoid tables, not soft-delete
  await EventType.bulkCreate([{ name: 'order.paid' }, { name: 'order.created' }]);
  ownerId = (await User.create({ name: 'Owner', email: 'owner@example.com', password_hash: 'x' })).id;
  otherId = (await User.create({ name: 'Other', email: 'other@example.com', password_hash: 'x' })).id;
});

afterAll(() => sequelize.close());

const newEndpoint = async () =>
  (await createEndpoint({ userId: ownerId, input: { url: 'https://example.com/hook', event_types: ['order.paid'] } }))
    .endpoint;

describe('tenant isolation (requirement 8)', () => {
  it('hides an endpoint from every other user, as 404', async () => {
    const endpoint = await newEndpoint();

    expect(await listEndpoints(otherId)).toHaveLength(0);
    await expect(getEndpoint({ userId: otherId, id: endpoint.id })).rejects.toMatchObject({ status: 404 });
    await expect(
      updateEndpoint({ userId: otherId, id: endpoint.id, input: { description: 'taken' } }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(rotateSecret({ userId: otherId, id: endpoint.id, graceSeconds: 0 })).rejects.toMatchObject({
      status: 404,
    });
    await expect(deleteEndpoint({ userId: otherId, id: endpoint.id })).rejects.toMatchObject({ status: 404 });

    // The owner still has it, unchanged.
    expect((await getEndpoint({ userId: ownerId, id: endpoint.id })).description).toBeNull();
  });
});

describe('secret rotation (requirement 1)', () => {
  it('keeps the old secret signing during the grace period', async () => {
    const endpoint = await newEndpoint();
    await rotateSecret({ userId: ownerId, id: endpoint.id, graceSeconds: 3600 });

    const secrets = (await getEndpoint({ userId: ownerId, id: endpoint.id })).secrets ?? [];
    expect(secrets.map((secret) => (secret.expires_at ? 'retiring' : 'active')).sort()).toEqual(['active', 'retiring']);
  });

  it('leaves exactly one active secret when rotations run at the same moment', async () => {
    const endpoint = await newEndpoint();

    // Rotations that overlap are refused with 409; ones that happen to run one after the other both succeed.
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () => rotateSecret({ userId: ownerId, id: endpoint.id, graceSeconds: 0 })),
    );

    for (const result of results) {
      if (result.status === 'rejected') expect(result.reason).toMatchObject({ status: 409 });
    }
    expect(results.some((result) => result.status === 'fulfilled')).toBe(true);
    expect(await EndpointSecret.count({ where: { endpoint_id: endpoint.id, expires_at: null } })).toBe(1);
  });
});
