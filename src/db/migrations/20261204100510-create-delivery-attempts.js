'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      // One row per HTTP try. Append-only: written once, never updated.
      // endpoint_id is a copy so AI diagnosis reads an endpoint's recent tries without a join.
      await queryInterface.createTable(
        'delivery_attempts',
        {
          id: {
            type: Sequelize.UUID,
            primaryKey: true,
            allowNull: false,
            defaultValue: Sequelize.literal('gen_random_uuid()'),
          },
          delivery_id: { type: Sequelize.UUID, allowNull: false },
          endpoint_id: { type: Sequelize.UUID, allowNull: false },
          attempt_no: { type: Sequelize.INTEGER, allowNull: false },
          started_at: { type: Sequelize.DATE, allowNull: false },
          duration_ms: { type: Sequelize.INTEGER, allowNull: false },
          // null when no HTTP response came back (timeout, DNS, refused connection...).
          status_code: { type: Sequelize.INTEGER },
          // null on success.
          error_class: { type: Sequelize.STRING(30) },
          // First ~512 characters of the response, secrets masked.
          response_snippet: { type: Sequelize.TEXT },
          created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
          updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
          deleted_at: { type: Sequelize.DATE },
          // Who made or last changed the row. null = the system (seeder, publisher, worker), not a user.
          created_by: { type: Sequelize.UUID, references: { model: 'users', key: 'id' } },
          updated_by: { type: Sequelize.UUID, references: { model: 'users', key: 'id' } },
        },
        { transaction },
      );

      await queryInterface.addConstraint('delivery_attempts', {
        name: 'delivery_attempts_error_class_check',
        type: 'check',
        fields: ['error_class'],
        where: {
          error_class: [
            'timeout',
            'dns',
            'tls',
            'conn_refused',
            'http_4xx',
            'http_5xx',
            'redirect',
            'too_large',
            'ssrf_blocked',
          ],
        },
        transaction,
      });

      // The copied endpoint_id must match the delivery's. No cascade: history is kept.
      await queryInterface.addConstraint('delivery_attempts', {
        name: 'delivery_attempts_delivery_endpoint_fk',
        type: 'foreign key',
        fields: ['delivery_id', 'endpoint_id'],
        references: { table: 'deliveries', fields: ['id', 'endpoint_id'] },
        transaction,
      });

      // Attempts of one delivery, in order; a number is used once.
      await queryInterface.addIndex('delivery_attempts', ['delivery_id', 'attempt_no'], {
        name: 'delivery_attempts_delivery_no_unique',
        unique: true,
        transaction,
      });
      // AI diagnosis: an endpoint's most recent tries.
      await queryInterface.addIndex('delivery_attempts', ['endpoint_id', { name: 'started_at', order: 'DESC' }], {
        name: 'delivery_attempts_endpoint_started',
        where: { deleted_at: null },
        transaction,
      });
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('delivery_attempts');
  },
};
