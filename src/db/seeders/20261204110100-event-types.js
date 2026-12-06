'use strict';

const eventTypes = [
  { name: 'order.created', description: 'An order was placed' },
  { name: 'order.paid', description: 'An order was paid' },
  { name: 'order.cancelled', description: 'An order was cancelled' },
  { name: 'order.refunded', description: 'An order was refunded' },
  { name: 'payment.failed', description: 'A payment attempt failed' },
  { name: 'customer.created', description: 'A customer was created' },
  { name: 'customer.updated', description: 'A customer was updated' },
];

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    await queryInterface.bulkInsert('event_types', eventTypes, { ignoreDuplicates: true });
  },

  async down(queryInterface) {
    await queryInterface.bulkDelete('event_types', { name: eventTypes.map((type) => type.name) });
  },
};
