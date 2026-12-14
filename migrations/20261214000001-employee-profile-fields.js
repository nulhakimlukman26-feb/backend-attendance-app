'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    const columns = await queryInterface.describeTable('employees');
    if (!columns.emergency_contact) {
      await queryInterface.addColumn('employees', 'emergency_contact', {
        type: Sequelize.STRING,
        allowNull: true,
      });
    }
    await queryInterface.changeColumn('employees', 'photo', {
      type: Sequelize.TEXT('medium'),
      allowNull: true,
    });
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.changeColumn('employees', 'photo', { type: Sequelize.TEXT, allowNull: true });
    await queryInterface.removeColumn('employees', 'emergency_contact');
  },
};
