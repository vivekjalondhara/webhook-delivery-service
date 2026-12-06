'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      // One row per (user, ordering key). Publish locks the row and takes next_seq,
      // so events published at the same moment still get a strict 1, 2, 3 order.
      await queryInterface.createTable(
        'ordering_keys',
        {
          user_id: {
            type: Sequelize.UUID,
            primaryKey: true,
            allowNull: false,
            references: { model: 'users', key: 'id' },
          },
          ordering_key: { type: Sequelize.STRING(255), primaryKey: true, allowNull: false },
          next_seq: { type: Sequelize.BIGINT, allowNull: false, defaultValue: 1 },
          created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
          updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
          deleted_at: { type: Sequelize.DATE },
          // Who made or last changed the row. null = the system (seeder, publisher, worker), not a user.
          created_by: { type: Sequelize.UUID, references: { model: 'users', key: 'id' } },
          updated_by: { type: Sequelize.UUID, references: { model: 'users', key: 'id' } },
        },
        { transaction },
      );

      await queryInterface.addConstraint('ordering_keys', {
        name: 'ordering_keys_next_seq_positive',
        type: 'check',
        fields: ['next_seq'],
        where: { next_seq: { [Sequelize.Op.gte]: 1 } },
        transaction,
      });
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('ordering_keys');
  },
};
