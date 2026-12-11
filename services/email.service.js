const nodemailer = require('nodemailer');
const config = require('../config/config');
const logger = require('../config/logger');
console.log('config.email.smtp', config.email.smtp);
const ApiError = require("../utils/ApiError");
const emailConfig = {
  service: 'gmail',
  auth: {
    type: 'OAuth2',
    ...config.email.smtp,
    ...config.google,
  },
}
const transport = nodemailer.createTransport(emailConfig);
/* istanbul ignore next */
if (config.env !== 'test') {
  transport
    .verify()
    .then(() => logger.info('Connected to email server'))
    .catch(() => logger.warn('Unable to connect to email server. Make sure you have configured the SMTP options in .env'));
}

/**
 * Send an email
 * @param {string} to
 * @param {string} subject
 * @param {string} text
 * @returns {Promise}
 */
const sendEmail = async ({to, subject, text}) => {
  const msg = { from: config.email.smtp.user, to, subject, text };
  const result = await transport.sendMail(msg);
  if (!result.response.startsWith('250 2.0.0 OK')) {
    throw new ApiError(422, '寄送確認信件失敗，請嘗試其他信箱');
  }
};

/**
 * Send reset password email
 * @param {string} to
 * @param {string} token
 * @returns {Promise}
 */
const sendResetPasswordEmail = async (to, token) => {
  const url = new URL("setPassword", config.frontEnd);
  url.searchParams.set("token", token);
  const minutes = config.jwt.resetPasswordExpirationMinutes;
  const text = `您好：
請在 ${minutes} 分鐘內點選以下連結重設密碼：
${url}
如果您沒有申請重設密碼，請忽略這封信。`;
  await sendEmail({ to, subject: "Task Board 重設密碼", text });
};

/**
 * Send verification email
 * @param {string} to
 * @param {string} token
 * @returns {Promise}
 */
const sendVerificationEmail = async (to, token) => {
  const subject = 'Email Verification';
  // replace this url with the link to the email verification page of your front-end app
  const verificationEmailUrl = `http://link-to-app/verify-email?token=${token}`;
  const text = `Dear user,
To verify your email, click on this link: ${verificationEmailUrl}
If you did not create an account, then ignore this email.`;
  await sendEmail(to, subject, text);
};

module.exports = {
  transport,
  sendEmail,
  sendResetPasswordEmail,
  sendVerificationEmail,
};
