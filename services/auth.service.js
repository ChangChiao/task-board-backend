const httpStatus = require('http-status');
const tokenService = require('./token.service');
const userService = require('./user.service');
const bcrypt = require('bcrypt');
const Token = require('../models/token.model');
const User = require('../models/user.model');
const ApiError = require('../utils/ApiError');
const { tokenTypes } = require('../config/tokens');
/**
 * Login with username and password
 * @param {string} email
 * @param {string} password
 * @returns {Promise<User>}
 */
const loginUserWithEmailAndPassword = async (email, password) => {
  const user = await userService.getUserByEmail(email, '+password +activeStatus');
  if (!user || !(await user.isPasswordMatch(password))) {
    throw new ApiError(httpStatus.UNAUTHORIZED, '帳號或密碼錯誤');
  }
  // 密碼對了才告知未驗證，避免洩漏信箱是否註冊過
  if (user.activeStatus !== 'normal' && user.activeStatus !== 'both') {
    throw new ApiError(httpStatus.FORBIDDEN, '請先至信箱點選驗證連結；沒收到信可以到「註冊」重新寄送');
  }
  return user;
};




/**
 * Logout
 * @param {string} refreshToken
 * @returns {Promise}
 */
const logout = async (refreshToken) => {
  const refreshTokenDoc = await Token.findOne({ token: refreshToken, type: tokenTypes.REFRESH, blacklisted: false });
  if (!refreshTokenDoc) {
    throw new ApiError(httpStatus.NOT_FOUND, 'Not found');
  }
  await refreshTokenDoc.remove();
};

/**
 * Refresh auth tokens
 * @param {string} refreshToken
 * @returns {Promise<Object>}
 */
const refreshAuth = async (refreshToken) => {
  try {
    const refreshTokenDoc = await tokenService.verifyToken(refreshToken, tokenTypes.REFRESH);
    const user = await userService.getUserById(refreshTokenDoc.user);
    if (!user) {
      throw new Error();
    }
    await refreshTokenDoc.remove();
    return tokenService.generateAuthTokens(user);
  } catch (error) {
    throw new ApiError(httpStatus.UNAUTHORIZED, 'Please authenticate');
  }
};

/**
 * Reset password
 * @param {string} resetPasswordToken
 * @param {string} newPassword
 * @returns {Promise}
 */
const resetPassword = async (resetPasswordToken, newPassword) => {
  const tokenDoc = await tokenService
    .verifyToken(resetPasswordToken, tokenTypes.RESET_PASSWORD)
    .catch(() => null);
  // 先刪掉 token 才改密碼：同一個連結同時送兩次，只有刪到的那次算數
  const claimed = tokenDoc && (await Token.findOneAndDelete({ _id: tokenDoc._id }));
  const user = claimed && (await User.findById(claimed.user));
  if (!user) {
    throw new ApiError(httpStatus.BAD_REQUEST, '重設連結無效或已過期');
  }
  // findByIdAndUpdate 不會觸發 save hook，要自己雜湊
  await User.findByIdAndUpdate(user._id, { password: await bcrypt.hash(newPassword, 12) });
  // 點得到重設信 = 信箱是本人的：還沒驗證的帳號一併視為已驗證。
  // 依「當下」的狀態條件更新，不會蓋掉同時發生的第三方登入（none→third）
  await User.updateOne({ _id: user._id, activeStatus: 'none' }, { activeStatus: 'normal' });
  await User.updateOne({ _id: user._id, activeStatus: 'third' }, { activeStatus: 'both' });
  await Token.deleteMany({ user: user._id, type: tokenTypes.RESET_PASSWORD });
  return user;
};

/**
 * Verify email
 * @param {string} verifyEmailToken
 * @returns {Promise}
 */
const verifyEmail = async (code, res) => {
  try {
    const verifyEmailTokenDoc = await tokenService.verifyCode(code)
    const user = await userService.getUserByEmail(verifyEmailTokenDoc.email, '+activeStatus');
    return user
  } catch (error) {
    throw new ApiError(httpStatus.UNAUTHORIZED, 'Email verification failed');
  }
};

module.exports = {
  loginUserWithEmailAndPassword,
  logout,
  refreshAuth,
  resetPassword,
  verifyEmail,
};
