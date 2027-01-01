'use strict';

require('dotenv').config();

const path = require('path');
const { createApp } = require('./src/app');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

const { app, config } = createApp({
  adminEmail: process.env.ADMIN_EMAIL || '',
  appUrl: process.env.APP_URL || '',
  secureCookies: process.env.NODE_ENV === 'production',
  dbPath: process.env.DATABASE_PATH || path.join(__dirname, 'data', 'kynvix.db'),
  smtp: {
    smtpHost: process.env.SMTP_HOST || '',
    smtpPort: process.env.SMTP_PORT || 587,
    smtpSecure: process.env.SMTP_SECURE === 'true',
    smtpUser: process.env.SMTP_USER || '',
    smtpPass: process.env.SMTP_PASS || '',
    mailFrom: process.env.MAIL_FROM || 'Kynvix <no-reply@example.com>',
  },
});

if (require.main === module) {
  app.listen(PORT, HOST, () => {
    console.log('\nKynvix is running.');
    console.log(`  Website:  http://localhost:${PORT}/`);
    console.log(`  Admin:    http://localhost:${PORT}/admin  (owner account only)`);
    console.log(`  Database: ${process.env.DATABASE_PATH || path.join(__dirname, 'data', 'kynvix.db')}`);
    console.log(`  Owner:    ${config.adminEmail || '(ADMIN_EMAIL is not set in .env — no admin account yet)'}`);
    console.log(
      process.env.SMTP_HOST
        ? `  Email:    sending via SMTP host ${process.env.SMTP_HOST}`
        : '  Email:    SMTP is not set — verification/reset links will be PRINTED in this terminal.'
    );
    console.log('\nPress Ctrl+C to stop.\n');
  });
}

module.exports = { app };
