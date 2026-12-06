'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      // One row per (endpoint, event type) the endpoint subscribes to.
      // id is the key, not (endpoint_id, event_type_name): a soft-deleted row stays in the table,
      // and the same pair must be addable again later.
      await queryInterface.createTable(
        'endpoint_event_types',
        {
          id: {
            type: Sequelize.UUID,
            primaryKey: true,
            allowNull: false,
            defaultValue: Sequelize.literal('gen_random_uuid()'),
          },
          endpoint_id: {
            type: Sequelize.UUID,
            allowNull: false,
            references: { model: 'endpoints', key: 'id' },
            onDelete: 'CASCADE',
          },
          event_type_name: {
            type: Sequelize.STRING(100),
            allowNull: false,
            references: { model: 'event_types', key: 'name' },
          },
          created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
          updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
          deleted_at: { type: Sequelize.DATE },
          // Who made or last changed the row. null = the system (seeder, publisher, worker), not a user.
          created_by: { type: Sequelize.UUID, references: { model: 'users', key: 'id' } },
          updated_by: { type: Sequelize.UUID, references: { model: 'users', key: 'id' } },
        },
        { transaction },
      );

      // An endpoint subscribes to a type at most once; deleted rows do not count.
      await queryInterface.addIndex('endpoint_event_types', ['endpoint_id', 'event_type_name'], {
        name: 'endpoint_event_types_unique',
        unique: true,
        where: { deleted_at: null },
        transaction,
      });
      // Publish looks up subscribers by event type.
      await queryInterface.addIndex('endpoint_event_types', ['event_type_name'], {
        name: 'endpoint_event_types_type',
        where: { deleted_at: null },
        transaction,
      });
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('endpoint_event_types');
  },
};
