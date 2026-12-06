'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable(
        'event_types',
        {
          name: { type: Sequelize.STRING(100), primaryKey: true, allowNull: false },
          description: { type: Sequelize.TEXT },
          is_active: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
          created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
          updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
          deleted_at: { type: Sequelize.DATE },
          // Who made or last changed the row. null = the system (seeder, publisher, worker), not a user.
          created_by: { type: Sequelize.UUID, references: { model: 'users', key: 'id' } },
          updated_by: { type: Sequelize.UUID, references: { model: 'users', key: 'id' } },
        },
        { transaction },
      );

      // Lowercase letters, digits and _, in dot-separated parts: order.paid
      await queryInterface.addConstraint('event_types', {
        name: 'event_types_name_format',
        type: 'check',
        fields: ['name'],
        where: { name: { [Sequelize.Op.regexp]: '^[a-z0-9_]+(\\.[a-z0-9_]+)+$' } },
        transaction,
      });
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('event_types');
  },
};
