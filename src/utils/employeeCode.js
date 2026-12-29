const { randomUUID } = require('node:crypto');
module.exports = (company) => {
  const code = company.name
    .toUpperCase()
    .replace(/^(CV|PT)[. ]+/, '')
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 3);
  return (code || 'EMP') + '-' + randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase();
};
