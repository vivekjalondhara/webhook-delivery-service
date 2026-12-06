'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable(
        'endpoints',
        {
          id: {
            type: Sequelize.UUID,
            primaryKey: true,
            allowNull: false,
            defaultValue: Sequelize.literal('gen_random_uuid()'),
          },
          user_id: { type: Sequelize.UUID, allowNull: false, references: { model: 'users', key: 'id' } },
          url: { type: Sequelize.TEXT, allowNull: false },
          description: { type: Sequelize.STRING(255) },
          status: { type: Sequelize.STRING(20), allowNull: false, defaultValue: 'active' },
          // Health, written by the workers. Failed tries in a row; 0 after any success.
          consecutive_failures: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
          // Start of the current failure streak; null while healthy. Old enough = disable.
          failing_since: { type: Sequelize.DATE },
          // Circuit breaker: no tries until this time (then one probe). null = closed.
          circuit_open_until: { type: Sequelize.DATE },
          // Why the system disabled the endpoint, shown to the owner. null when the owner did it.
          disabled_reason: { type: Sequelize.STRING(255) },
          created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
          updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
          deleted_at: { type: Sequelize.DATE },
          // Who made or last changed the row. null = the system (seeder, publisher, worker), not a user.
          created_by: { type: Sequelize.UUID, references: { model: 'users', key: 'id' } },
          updated_by: { type: Sequelize.UUID, references: { model: 'users', key: 'id' } },
        },
        { transaction },
      );

      await queryInterface.addConstraint('endpoints', {
        name: 'endpoints_status_check',
        type: 'check',
        fields: ['status'],
        where: { status: ['active', 'disabled'] },
        transaction,
      });
      await queryInterface.addConstraint('endpoints', {
        name: 'endpoints_consecutive_failures_check',
        type: 'check',
        fields: ['consecutive_failures'],
        where: { consecutive_failures: { [Sequelize.Op.gte]: 0 } },
        transaction,
      });
      await queryInterface.addIndex('endpoints', ['user_id'], {
        name: 'endpoints_user_id',
        where: { deleted_at: null },
        transaction,
      });
      // Lets deliveries reference (endpoint_id, user_id), so a delivery can never join another user's endpoint.
      await queryInterface.addConstraint('endpoints', {
        name: 'endpoints_id_user_unique',
        type: 'unique',
        fields: ['id', 'user_id'],
        transaction,
      });
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('endpoints');
  },
};
