'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      // expires_at: null = active, future = retiring (still signs during a rotation), past = expired.
      await queryInterface.createTable(
        'endpoint_secrets',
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
          secret_encrypted: { type: Sequelize.TEXT, allowNull: false },
          expires_at: { type: Sequelize.DATE },
          created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
          updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
          deleted_at: { type: Sequelize.DATE },
          // Who made or last changed the row. null = the system (seeder, publisher, worker), not a user.
          created_by: { type: Sequelize.UUID, references: { model: 'users', key: 'id' } },
          updated_by: { type: Sequelize.UUID, references: { model: 'users', key: 'id' } },
        },
        { transaction },
      );

      await queryInterface.addIndex('endpoint_secrets', ['endpoint_id'], {
        name: 'endpoint_secrets_endpoint_id',
        where: { deleted_at: null },
        transaction,
      });
      // At most one active secret per endpoint, even if two rotations race.
      await queryInterface.addIndex('endpoint_secrets', ['endpoint_id'], {
        name: 'endpoint_secrets_one_active',
        unique: true,
        where: { expires_at: null, deleted_at: null },
        transaction,
      });
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('endpoint_secrets');
  },
};
