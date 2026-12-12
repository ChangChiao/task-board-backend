const express = require("express");
const passport = require("passport");
const validate = require("../middlewares/validate");
const authValidation = require("../validations/auth.validation");
const authController = require("../controllers/auth.controller");
const catchAsync = require("../utils/catchAsync");
const config = require("../config/config");
const rateLimit = require("../middlewares/rateLimit");
const router = express.Router();

// 同一個 IP 15 分鐘內：猜密碼、驗證碼失敗最多 10 次（成功的不算）；會寄信的最多 5 次
const FIFTEEN_MINUTES = 15 * 60 * 1000;
const tryLimit = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  max: 10,
  message: "嘗試太多次，請 15 分鐘後再試",
  onlyFailures: true,
});
const mailLimit = rateLimit({ windowMs: FIFTEEN_MINUTES, max: 5, message: "寄信太多次，請 15 分鐘後再試" });

// google登入
router.get(
  "/google",
  passport.authenticate("google", {
    scope: ["email", "profile"],
  })
);

//使用者授權成功後給google通知後端用的api
router.get(
  "/google/callback",
  passport.authenticate("google", {
    session: false,
  }),
  authController.signInByGoogle
);

router.get("/facebook", passport.authenticate("facebook"));
// facebook callback

router.get(
  "/facebook/callback",
  passport.authenticate("facebook", {
    session: false,
  }),
  authController.signInByFacebook
);

router.post(
  "/register",
  mailLimit,
  validate(authValidation.register),
  authController.register
);

router.post("/login", tryLimit, validate(authValidation.login), authController.login);
router.post("/logout", validate(authValidation.logout), authController.logout);
router.post(
  "/forgot-password",
  mailLimit,
  validate(authValidation.forgotPassword),
  authController.forgotPassword
);
router.post(
  "/reset-password",
  tryLimit,
  validate(authValidation.resetPassword),
  authController.resetPassword
);
// 舊版驗證信是 GET 連結，導到前端設定密碼頁
router.get("/verify-email", (req, res) => {
  const link = new URL("setPassword", config.frontEnd);
  link.searchParams.set("code", req.query.code || "");
  res.redirect(link.toString());
});
router.post(
  "/verify-email",
  tryLimit,
  validate(authValidation.verifyEmail),
  authController.verifyEmail
);

module.exports = router;
