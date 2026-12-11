const jwt = require("jsonwebtoken");
const moment = require("moment");
const httpStatus = require("http-status");
const config = require("../config/config");
const { Token, User } = require("../models");
const ApiError = require("../utils/ApiError");
const { tokenTypes } = require("../config/tokens");

/**
 * Generate token
 * @param {Object} user
 * @returns {string}
 */
const generateToken = (user, res) => {
  const token = jwt.sign({ id: user._id, type: tokenTypes.ACCESS }, config.jwt.secret, {
    expiresIn: "1d",
  });
  return token;
};

const generateVerifyCode = (email) => {
  // 信裡寫 24 小時內有效
  const token = jwt.sign({ email, type: tokenTypes.VERIFY_EMAIL }, config.jwt.secret, {
    expiresIn: "24h",
  });
  return token;
}

const verifyCode = (code) => {
  return new Promise((resolve, reject) => {
    jwt.verify(code, config.jwt.secret, (error, payload) => {
      // 只接受驗證信的 token，access/refresh 等不能拿來驗證信箱
      if (error || payload.type !== tokenTypes.VERIFY_EMAIL || !payload.email) {
        reject(new Error("Invalid verify code"));
      } else {
        resolve(payload);
      }
    });
  });
};

// payload 用 id，passport jwtVerify 以 payload.id 找使用者
const signToken = (userId, expires, type) =>
  jwt.sign({ id: userId, type, exp: expires.unix() }, config.jwt.secret);

/**
 * Save a token
 * @param {string} token
 * @param {ObjectId} userId
 * @param {Moment} expires
 * @param {string} type
 * @param {boolean} [blacklisted]
 * @returns {Promise<Token>}
 */
const saveToken = async (token, userId, expires, type, blacklisted = false) => {
  const tokenDoc = await Token.create({
    token,
    user: userId,
    expires: expires.toDate(),
    type,
    blacklisted,
  });
  return tokenDoc;
};

/**
 * Verify token and return token doc (or throw an error if it is not valid)
 * @param {string} token
 * @returns {Promise<Token>}
 */
const verifyToken = async (token, type) => {
  // 簽章／過期、類型都要對，且必須是有存下來、沒被作廢的 token（用過即刪 = 只能用一次）
  const payload = jwt.verify(token, config.jwt.secret);
  if (payload.type !== type) {
    throw new Error("Token not found");
  }
  const tokenDoc = await Token.findOne({ token, type, user: payload.id, blacklisted: false });
  if (!tokenDoc) {
    throw new Error("Token not found");
  }
  return tokenDoc;
};

/**
 * Generate auth tokens
 * @param {User} user
 * @returns {Promise<Object>}
 */
const generateAuthTokens = async (user) => {
  const accessTokenExpires = moment().add(
    config.jwt.accessExpirationMinutes,
    "minutes"
  );
  const accessToken = signToken(user.id, accessTokenExpires, tokenTypes.ACCESS);

  const refreshTokenExpires = moment().add(
    config.jwt.refreshExpirationDays,
    "days"
  );
  const refreshToken = signToken(user.id, refreshTokenExpires, tokenTypes.REFRESH);
  await saveToken(
    refreshToken,
    user.id,
    refreshTokenExpires,
    tokenTypes.REFRESH
  );

  return {
    access: {
      token: accessToken,
      expires: accessTokenExpires.toDate(),
    },
    refresh: {
      token: refreshToken,
      expires: refreshTokenExpires.toDate(),
    },
  };
};

/**
 * Generate reset password token
 * @param {string} email
 * @returns {Promise<string>}
 */
const generateResetPasswordToken = async (email) => {
  const user = await User.findOne({ email });
  if (!user) {
    throw new ApiError(httpStatus.NOT_FOUND, "No users found with this email");
  }
  const expires = moment().add(
    config.jwt.resetPasswordExpirationMinutes,
    "minutes"
  );
  const resetPasswordToken = signToken(user.id, expires, tokenTypes.RESET_PASSWORD);
  await saveToken(
    resetPasswordToken,
    user.id,
    expires,
    tokenTypes.RESET_PASSWORD
  );
  return resetPasswordToken;
};

/**
 * Generate verify email token
 * @param {User} user
 * @returns {Promise<string>}
 */
const generateVerifyEmailToken = async (user) => {
  const expires = moment().add(
    config.jwt.verifyEmailExpirationMinutes,
    "minutes"
  );
  const verifyEmailToken = signToken(user.id, expires, tokenTypes.VERIFY_EMAIL);
  await saveToken(verifyEmailToken, user.id, expires, tokenTypes.VERIFY_EMAIL);
  return verifyEmailToken;
};

module.exports = {
  generateToken,
  saveToken,
  generateVerifyCode,
  verifyCode,
  verifyToken,
  generateAuthTokens,
  generateResetPasswordToken,
  generateVerifyEmailToken,
};
