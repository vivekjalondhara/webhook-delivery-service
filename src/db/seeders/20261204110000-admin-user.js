'use strict';

// ** Utils **
// Lets this JS seeder reuse the TypeScript password helper, so the API and seeder hash the same way.
require('tsx/cjs/api').register();
const { hashPassword } = require('../../utils/password.ts');

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    const name = process.env.ADMIN_NAME || 'Admin';
    const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
    const password = process.env.ADMIN_PASSWORD || '';

    // No default admin password: stop instead of creating a weak account.
    if (!email) throw new Error('ADMIN_EMAIL is required to seed the admin user');
    if (password.length < 12) throw new Error('ADMIN_PASSWORD must be at least 12 characters');

    // ignoreDuplicates: if this email already exists, leave it alone.
    await queryInterface.bulkInsert(
      'users',
      [{ name, email, password_hash: await hashPassword(password), is_admin: true }],
      { ignoreDuplicates: true },
    );
  },

  async down(queryInterface) {
    const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
    await queryInterface.bulkDelete('users', { email, is_admin: true });
  },
};
