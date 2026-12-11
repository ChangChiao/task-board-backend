const httpStatus = require("http-status");
const bcrypt = require("bcrypt");
const { User, Token } = require("../models");
const logger = require("../config/logger");
const catchAsync = require("../utils/catchAsync");
const ApiError = require("../utils/ApiError");
const {
  oauthService,
  authService,
  userService,
  tokenService,
  emailService,
} = require("../services");

const register = catchAsync(async (req, res) => {
  await userService.createUser(req.body);
  // 驗證信箱前不發 token
  res.status(httpStatus.CREATED).send({
    message: "已寄出驗證信，請至信箱點選連結完成註冊",
    status: "success"
  });
});

const login = catchAsync(async (req, res) => {
  const { email, password } = req.body;
  const user = await authService.loginUserWithEmailAndPassword(email, password);
  const tokens = await tokenService.generateAuthTokens(user);
  const { password: _, activeStatus, ...safeUser } = user.toObject();
  res.status(httpStatus.OK).send({
    data: { user: safeUser, tokens },
    message: "登入成功",
    status: "success"
  });
});

const signInByGoogle = catchAsync(async (req, res) => {
  const { sub, email, name, picture } = req.user;
  const data = {
    id: sub,
    email,
    name,
    picture,
  };
  oauthService.thirdPartySignIn("google", data, res);
});

const signInByFacebook = catchAsync(async (req, res) => {
  const { id, email, name, picture } = req.user;
  const data = {
    id,
    email,
    name,
    picture: picture.data.url,
  };
  oauthService.thirdPartySignIn("facebook", data, res);
});

const logout = catchAsync(async (req, res) => {
  await authService.logout(req.body.refreshToken);
  res.status(httpStatus.NO_CONTENT).send({
    message: "登出成功",
    status: "success"
  });
});

const refreshTokens = catchAsync(async (req, res) => {
  const tokens = await authService.refreshAuth(req.body.refreshToken);
  res.send({ ...tokens });
});

const forgotPassword = catchAsync(async (req, res) => {
  // 同一個帳號一分鐘內只寄一封：用條件更新搶冷卻時間，同時送來的請求只有一個會寄
  const cooldown = new Date(Date.now() - 60 * 1000);
  const user = await User.findOneAndUpdate(
    {
      email: req.body.email,
      $or: [{ resetMailSentAt: { $exists: false } }, { resetMailSentAt: { $lt: cooldown } }],
    },
    { resetMailSentAt: new Date() }
  );
  // 不論信箱有沒有註冊、是不是在冷卻中，都回一樣的訊息；
  // 先回應再寄信，回應時間也不會透露信箱有沒有註冊
  res.send({ message: "如果這個信箱有註冊，會收到重設密碼信", status: "success" });
  if (user) sendResetMail(user);
});

const sendResetMail = async (user) => {
  let token;
  try {
    token = await tokenService.generateResetPasswordToken(user.email);
    await emailService.sendResetPasswordEmail(user.email, token);
  } catch (error) {
    // 沒寄出去：作廢 token、還原冷卻，讓使用者可以馬上再試
    logger.error(`reset password mail failed: ${error.message}`);
    await Promise.all([
      token && Token.deleteOne({ token }),
      User.updateOne({ _id: user._id }, { $unset: { resetMailSentAt: 1 } }),
    ]).catch((cleanupError) => logger.error(`reset mail cleanup failed: ${cleanupError.message}`));
  }
};

const resetPassword = catchAsync(async (req, res) => {
  const user = await authService.resetPassword(req.body.token, req.body.password);
  const tokens = await tokenService.generateAuthTokens(user);
  res.send({ data: { tokens }, message: "密碼已重設", status: "success" });
});

const sendVerificationEmail = catchAsync(async (req, res) => {
  const verifyEmailToken = await tokenService.generateVerifyEmailToken(
    req.user
  );
  await emailService.sendVerificationEmail(req.user.email, verifyEmailToken);
  res.status(httpStatus.NO_CONTENT).send();
});

const verifyEmail = catchAsync(async (req, res) => {
  const { code, password } = req.body;
  // 過期、被竄改或找不到使用者都視為連結無效（前端據此顯示重新註冊）
  const user = await authService.verifyEmail(code).catch(() => null);
  if (!user) {
    throw new ApiError(httpStatus.BAD_REQUEST, "驗證連結無效");
  }
  const nextStatus = { none: "normal", third: "both" }[user.activeStatus];
  if (!nextStatus) {
    throw new ApiError(httpStatus.BAD_REQUEST, "帳號已完成註冊，請直接登入");
  }
  // 條件更新：同一個連結只能用一次。findOneAndUpdate 不會觸發 save hook，要自己雜湊
  const updated = await User.findOneAndUpdate(
    { _id: user._id, activeStatus: user.activeStatus },
    { activeStatus: nextStatus, password: await bcrypt.hash(password, 12) }
  );
  if (!updated) {
    throw new ApiError(httpStatus.BAD_REQUEST, "帳號已完成註冊，請直接登入");
  }
  const tokens = await tokenService.generateAuthTokens(user);
  res.send({ data: { tokens }, message: "註冊完成", status: "success" });
});

module.exports = {
  register,
  login,
  logout,
  refreshTokens,
  forgotPassword,
  resetPassword,
  signInByGoogle,
  signInByFacebook,
  sendVerificationEmail,
  verifyEmail,
};
