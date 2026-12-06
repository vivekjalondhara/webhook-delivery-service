'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('endpoints', 'circuit_probe_until', { type: Sequelize.DATE });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn('endpoints', 'circuit_probe_until');
  },
};
