const httpStatus = require("http-status");
const bcrypt = require("bcrypt");
const { User } = require("../models");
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
  const resetPasswordToken = await tokenService.generateResetPasswordToken(
    req.body.email
  );
  await emailService.sendResetPasswordEmail(req.body.email, resetPasswordToken);
  res.status(httpStatus.NO_CONTENT).send();
});

const resetPassword = catchAsync(async (req, res) => {
  await authService.resetPassword(req.query.token, req.body.password);
  res.status(httpStatus.NO_CONTENT).send();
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
