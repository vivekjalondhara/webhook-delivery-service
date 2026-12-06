'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    const { Op } = Sequelize;

    await queryInterface.sequelize.transaction(async (transaction) => {
      // A message a publisher sent for one user. Never changed after insert.
      // created_at is when it was accepted: the 24-hour delivery clock starts here.
      await queryInterface.createTable(
        'events',
        {
          id: {
            type: Sequelize.UUID,
            primaryKey: true,
            allowNull: false,
            defaultValue: Sequelize.literal('gen_random_uuid()'),
          },
          user_id: { type: Sequelize.UUID, allowNull: false, references: { model: 'users', key: 'id' } },
          event_type: {
            type: Sequelize.STRING(100),
            allowNull: false,
            references: { model: 'event_types', key: 'name' },
          },
          payload: { type: Sequelize.JSONB, allowNull: false },
          // sha256 of the payload: tells a true retry apart from a reused key with a different payload.
          payload_hash: { type: Sequelize.CHAR(64), allowNull: false },
          idempotency_key: { type: Sequelize.STRING(255), allowNull: false },
          ordering_key: { type: Sequelize.STRING(255) },
          ordering_seq: { type: Sequelize.BIGINT },
          created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
          updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
          deleted_at: { type: Sequelize.DATE },
          // Who made or last changed the row. null = the system (seeder, publisher, worker), not a user.
          created_by: { type: Sequelize.UUID, references: { model: 'users', key: 'id' } },
          updated_by: { type: Sequelize.UUID, references: { model: 'users', key: 'id' } },
        },
        { transaction },
      );

      // A publisher retrying the same request gets the same event back. Not partial on deleted_at:
      // a key stays used even after the event is deleted.
      await queryInterface.addIndex('events', ['user_id', 'idempotency_key'], {
        name: 'events_idempotency_unique',
        unique: true,
        transaction,
      });

      // Both or neither: an ordered event always has its sequence number.
      await queryInterface.addConstraint('events', {
        name: 'events_ordering_both_or_neither',
        type: 'check',
        fields: ['ordering_key', 'ordering_seq'],
        where: {
          [Op.or]: [
            { ordering_key: null, ordering_seq: null },
            { ordering_key: { [Op.ne]: null }, ordering_seq: { [Op.ne]: null } },
          ],
        },
        transaction,
      });

      // The ordering key must exist for the same user.
      await queryInterface.addConstraint('events', {
        name: 'events_ordering_key_fk',
        type: 'foreign key',
        fields: ['user_id', 'ordering_key'],
        references: { table: 'ordering_keys', fields: ['user_id', 'ordering_key'] },
        transaction,
      });

      // Targets for the deliveries composite foreign keys.
      await queryInterface.addConstraint('events', {
        name: 'events_id_user_unique',
        type: 'unique',
        fields: ['id', 'user_id'],
        transaction,
      });
      await queryInterface.addConstraint('events', {
        name: 'events_id_ordering_unique',
        type: 'unique',
        fields: ['id', 'ordering_key', 'ordering_seq'],
        transaction,
      });

      // A user's event history, newest first.
      await queryInterface.addIndex('events', ['user_id', { name: 'created_at', order: 'DESC' }], {
        name: 'events_user_created',
        where: { deleted_at: null },
        transaction,
      });
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('events');
  },
};
