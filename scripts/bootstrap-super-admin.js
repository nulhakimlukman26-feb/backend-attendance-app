// Explicit, one-time promotion. Never select an account by order or by default.
const db = require('../src/models');
async function bootstrap(id) {
  if (!id) throw new Error('Usage: node scripts/bootstrap-super-admin.js <existing-admin-id>');
  await db.sequelize.transaction(async (transaction) => {
    const admins = await db.User.findAll({
      where: { role: ['ADMIN', 'SUPER_ADMIN'] },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (admins.some((u) => u.role === 'SUPER_ADMIN'))
      throw new Error('Super Admin already exists. Use Akun Pengguna.');
    const user = admins.find((u) => u.id === id);
    if (!user) throw new Error('Expected an existing ADMIN account ID');
    await user.update({ role: 'SUPER_ADMIN' }, { transaction });
    await db.Session.destroy({ where: { userId: id }, transaction });
  });
}
if (require.main === module)
  bootstrap(process.argv[2])
    .then(() => console.log('Super Admin enabled. Sign in again.'))
    .catch((e) => {
      console.error(e.message);
      process.exitCode = 1;
    })
    .finally(() => db.sequelize.close());
module.exports = bootstrap;
