'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable(
        'users',
        {
          id: {
            type: Sequelize.UUID,
            primaryKey: true,
            allowNull: false,
            defaultValue: Sequelize.literal('gen_random_uuid()'),
          },
          name: { type: Sequelize.STRING(100), allowNull: false },
          email: { type: Sequelize.STRING(255), allowNull: false },
          password_hash: { type: Sequelize.TEXT, allowNull: false },
          is_admin: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
          is_active: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
          last_login_at: { type: Sequelize.DATE },
          created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
          updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
          deleted_at: { type: Sequelize.DATE },
          // Who made or last changed the row. null = the system (seeder, publisher, worker), not a user.
          created_by: { type: Sequelize.UUID, references: { model: 'users', key: 'id' } },
          updated_by: { type: Sequelize.UUID, references: { model: 'users', key: 'id' } },
        },
        { transaction },
      );

      // Partial index: a soft-deleted user's email can be registered again.
      await queryInterface.addIndex('users', ['email'], {
        name: 'users_email_unique',
        unique: true,
        where: { deleted_at: null },
        transaction,
      });
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('users');
  },
};
