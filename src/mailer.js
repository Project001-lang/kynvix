'use strict';

const nodemailer = require('nodemailer');

/**
 * createMailer(config)
 * - If SMTP_HOST is set, real email is sent with nodemailer.
 * - If SMTP_HOST is empty, the email is printed in the terminal instead
 *   (so verification / reset links still work during development).
 */
function createMailer(config = {}, logger = console) {
  const from = config.mailFrom || 'Kynvix <no-reply@example.com>';

  if (!config.smtpHost) {
    return {
      via: 'printed',
      async sendEmail({ to, subject, text }) {
        logger.log('\n--- EMAIL (SMTP not set, printed instead of sent) ---');
        logger.log(`To: ${to}`);
        logger.log(`From: ${from}`);
        logger.log(`Subject: ${subject}`);
        logger.log('');
        logger.log(text);
        logger.log('--- END EMAIL ---\n');
        return { delivered: false, printed: true };
      },
    };
  }

  const transporter = nodemailer.createTransport({
    host: config.smtpHost,
    port: Number(config.smtpPort || 587),
    secure: config.smtpSecure === true || String(config.smtpSecure) === 'true',
    auth: config.smtpUser ? { user: config.smtpUser, pass: config.smtpPass || '' } : undefined,
  });

  return {
    via: 'smtp',
    async sendEmail({ to, subject, text }) {
      const info = await transporter.sendMail({ from, to, subject, text });
      logger.log(`Email sent to ${to} (${info.messageId})`);
      return { delivered: true, printed: false, id: info.messageId };
    },
  };
}

module.exports = { createMailer };
