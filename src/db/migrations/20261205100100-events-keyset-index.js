'use strict';

// Keyset pagination of a tenant's events (GET /api/events?before=<id>) orders by (created_at, id):
// the index carries id too, so each page is one index range scan, no sort, however deep.
// It replaces events_user_created, whose columns it starts with.

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.addIndex(
        'events',
        ['user_id', { name: 'created_at', order: 'DESC' }, { name: 'id', order: 'DESC' }],
        {
          name: 'events_user_created_id',
          where: { deleted_at: null },
          transaction,
        },
      );
      await queryInterface.removeIndex('events', 'events_user_created', { transaction });
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.addIndex('events', ['user_id', { name: 'created_at', order: 'DESC' }], {
        name: 'events_user_created',
        where: { deleted_at: null },
        transaction,
      });
      await queryInterface.removeIndex('events', 'events_user_created_id', { transaction });
    });
  },
};
