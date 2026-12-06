'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    const { Op } = Sequelize;

    await queryInterface.sequelize.transaction(async (transaction) => {
      // The job of sending one event to one endpoint. id is also sent as the webhook-id header.
      // user_id, ordering_key and ordering_seq are copies (no join in worker queries);
      // composite foreign keys below keep the copies correct.
      await queryInterface.createTable(
        'deliveries',
        {
          id: {
            type: Sequelize.UUID,
            primaryKey: true,
            allowNull: false,
            defaultValue: Sequelize.literal('gen_random_uuid()'),
          },
          event_id: { type: Sequelize.UUID, allowNull: false },
          endpoint_id: { type: Sequelize.UUID, allowNull: false },
          user_id: { type: Sequelize.UUID, allowNull: false, references: { model: 'users', key: 'id' } },
          ordering_key: { type: Sequelize.STRING(255) },
          ordering_seq: { type: Sequelize.BIGINT },
          status: { type: Sequelize.STRING(20), allowNull: false, defaultValue: 'pending' },
          attempt_count: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
          next_attempt_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
          // event.created_at + 24h (configurable): no retry after this, the delivery becomes dead.
          expires_at: { type: Sequelize.DATE, allowNull: false },
          // Lease: the worker holding it, and until when. A crashed worker's lease runs out.
          locked_by: { type: Sequelize.STRING(100) },
          locked_until: { type: Sequelize.DATE },
          last_error_class: { type: Sequelize.STRING(30) },
          // Set on a manual re-send: the original delivery.
          replayed_from: { type: Sequelize.UUID, references: { model: 'deliveries', key: 'id' } },
          finished_at: { type: Sequelize.DATE },
          created_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
          updated_at: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('now') },
          deleted_at: { type: Sequelize.DATE },
          // Who made or last changed the row. null = the system (seeder, publisher, worker), not a user.
          created_by: { type: Sequelize.UUID, references: { model: 'users', key: 'id' } },
          updated_by: { type: Sequelize.UUID, references: { model: 'users', key: 'id' } },
        },
        { transaction },
      );

      await queryInterface.addConstraint('deliveries', {
        name: 'deliveries_status_check',
        type: 'check',
        fields: ['status'],
        where: { status: ['pending', 'in_flight', 'succeeded', 'dead', 'cancelled'] },
        transaction,
      });

      // Composite foreign keys: the event and the endpoint must belong to the delivery's user,
      // and the copied ordering values must match the event. No cascade: history is kept.
      await queryInterface.addConstraint('deliveries', {
        name: 'deliveries_event_user_fk',
        type: 'foreign key',
        fields: ['event_id', 'user_id'],
        references: { table: 'events', fields: ['id', 'user_id'] },
        transaction,
      });
      await queryInterface.addConstraint('deliveries', {
        name: 'deliveries_endpoint_user_fk',
        type: 'foreign key',
        fields: ['endpoint_id', 'user_id'],
        references: { table: 'endpoints', fields: ['id', 'user_id'] },
        transaction,
      });
      await queryInterface.addConstraint('deliveries', {
        name: 'deliveries_event_ordering_fk',
        type: 'foreign key',
        fields: ['event_id', 'ordering_key', 'ordering_seq'],
        references: { table: 'events', fields: ['id', 'ordering_key', 'ordering_seq'] },
        transaction,
      });

      // Target for the delivery_attempts composite foreign key.
      await queryInterface.addConstraint('deliveries', {
        name: 'deliveries_id_endpoint_unique',
        type: 'unique',
        fields: ['id', 'endpoint_id'],
        transaction,
      });

      // One original delivery per (event, endpoint); re-sends are extra rows with replayed_from set.
      await queryInterface.addIndex('deliveries', ['event_id', 'endpoint_id'], {
        name: 'deliveries_original_unique',
        unique: true,
        where: { replayed_from: null },
        transaction,
      });

      // At most one open re-send per original: two re-send clicks (or bulk runs) at the same moment
      // cannot both queue the same delivery again.
      await queryInterface.addIndex('deliveries', ['replayed_from'], {
        name: 'deliveries_one_open_replay',
        unique: true,
        where: { status: ['pending', 'in_flight'], deleted_at: null },
        transaction,
      });

      // Partial indexes hold only open work, so they stay small however big the table grows.
      // deleted_at: null matches the filter Sequelize adds on paranoid models.

      // Worker: find due work.
      await queryInterface.addIndex('deliveries', ['next_attempt_at'], {
        name: 'deliveries_due',
        where: { status: 'pending', deleted_at: null },
        transaction,
      });
      // Worker: find work a crashed worker left behind.
      await queryInterface.addIndex('deliveries', ['locked_until'], {
        name: 'deliveries_lease',
        where: { status: 'in_flight', deleted_at: null },
        transaction,
      });
      // Ordering gate: is an earlier delivery for the same endpoint and key still open?
      await queryInterface.addIndex('deliveries', ['endpoint_id', 'ordering_key', 'ordering_seq'], {
        name: 'deliveries_ordering_gate',
        where: { ordering_key: { [Op.ne]: null }, status: ['pending', 'in_flight'], deleted_at: null },
        transaction,
      });
      // History of one event, re-sends included.
      await queryInterface.addIndex('deliveries', ['event_id'], {
        name: 'deliveries_event',
        where: { deleted_at: null },
        transaction,
      });
      // History and bulk re-send by endpoint and time range.
      await queryInterface.addIndex('deliveries', ['endpoint_id', { name: 'created_at', order: 'DESC' }], {
        name: 'deliveries_endpoint_created',
        where: { deleted_at: null },
        transaction,
      });
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('deliveries');
  },
};
