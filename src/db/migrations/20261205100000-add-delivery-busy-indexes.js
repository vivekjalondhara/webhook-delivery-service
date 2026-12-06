'use strict';

// Indexes for the per-endpoint and per-tenant concurrency caps (claimDelivery, keepClaimable) and for
// parking and releasing an endpoint's pending deliveries when its circuit opens and closes.
// Partial, so they hold only open work and stay small however big the table grows.

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      // In-flight count per endpoint (cap) and pending rows per endpoint (park / release).
      await queryInterface.addIndex('deliveries', ['endpoint_id', 'status'], {
        name: 'deliveries_endpoint_open',
        where: { status: ['pending', 'in_flight'], deleted_at: null },
        transaction,
      });
      // In-flight count per tenant (cap).
      await queryInterface.addIndex('deliveries', ['user_id'], {
        name: 'deliveries_user_in_flight',
        where: { status: 'in_flight', deleted_at: null },
        transaction,
      });
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.removeIndex('deliveries', 'deliveries_user_in_flight', { transaction });
      await queryInterface.removeIndex('deliveries', 'deliveries_endpoint_open', { transaction });
    });
  },
};
