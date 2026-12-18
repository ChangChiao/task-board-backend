const dotenv = require("dotenv");
const path = require("path");
const Joi = require("joi");

dotenv.config({ path: path.join(__dirname, "../.env") });

const envVarsSchema = Joi.object()
  .keys({
    NODE_ENV: Joi.string()
      .valid("production", "development", "test")
      .required(),
    PORT: Joi.number().default(3000),
    TRUST_PROXY: Joi.number().integer().min(0).empty("").description("前面有幾層 proxy（Vercel、Render 等通常是 1），次數限制才認得出真正的 IP"),
    MONGODB_URL: Joi.string().required().description("Mongo DB url"),
    IMGUR_CLIENTID: Joi.string().description("clientId for imgur"),
    IMGUR_CLIENT_SECRET: Joi.string().description("secret for imgur"),
    IMGUR_REFRESH_TOKEN: Joi.string().description("refresh token for imgur"),
    IMGUR_ALBUM_ID: Joi.string().description("album for imgur"),
    JWT_SECRET: Joi.string().required().description("JWT secret key"),
    JWT_EXPIRES_DAY: Joi.string().description("JWT expire days"),
    JWT_ACCESS_EXPIRATION_MINUTES: Joi.number().default(1440),
    JWT_REFRESH_EXPIRATION_DAYS: Joi.number().default(30),
    JWT_RESET_PASSWORD_EXPIRATION_MINUTES: Joi.number().default(30),
    SMTP_USERNAME: Joi.string().description("username for email server"),
    EMAIL_FROM: Joi.string().description(
      "the from field in the emails sent by the app"
    ),
    GOOGLE_CLIENT_ID: Joi.string().description("clientId for google"),
    GOOGLE_CLIENT_SECRET: Joi.string().description("secret for google"),
    GOOGLE_REFRESH_TOKEN: Joi.string().description("token for google"),
    FACEBOOK_CLIENT_ID: Joi.string().description("clientId for fb"),
    FACEBOOK_CLIENT_SECRET: Joi.string().description("secret for fb"),
    LINE_PAY_CHANNELID: Joi.number().description("channelID for linePay"),
    LINE_PAY_SECRET: Joi.string().description("secretKey for linePay"),
    LINE_PAY_VERSION: Joi.string().description("version for linePay"),
    LINE_PAY_SITE: Joi.string().description("api url for linePay"),
    CALLBACK_URL_DEV: Joi.string().description("dev callbackurl for oauth"),
    CALLBACK_URL_PRD: Joi.string().description("prd callbackurl for oauth"),
    FRONTEND_URL_DEV: Joi.string().description("dev website url"),
    FRONTEND_URL_PRD: Joi.string().description("prd website url"),
  })
  .unknown();

const { value: envVars, error } = envVarsSchema
  .prefs({ errors: { label: "key" } })
  // 空字串當成沒設（Render、.env 留空的選填變數不會讓啟動失敗；必填的照樣報缺）
  .validate(Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== "")));

if (error) {
  throw new Error(`Config validation error: ${error.message}`);
}
// 正式環境不在 Vercel 又沒設 TRUST_PROXY：在 proxy 後面的話所有人會共用同一個次數限制，一個人打錯密碼就鎖住全站
if (envVars.NODE_ENV === "production" && envVars.TRUST_PROXY === undefined && !process.env.VERCEL) {
  throw new Error("Config validation error: 請設定 TRUST_PROXY（前面有幾層 proxy；直接對外填 0）");
}
// 正式環境一定要有前後端網址：沒設的話伺服器照樣啟動，但註冊、忘記密碼、OAuth、LINE Pay 用到時才壞
if (envVars.NODE_ENV === "production") {
  const missing = ["FRONTEND_URL_PRD", "CALLBACK_URL_PRD"].filter((key) => !envVars[key]);
  if (missing.length) {
    throw new Error(`Config validation error: 請設定 ${missing.join("、")}`);
  }
}

module.exports = {
  env: envVars.NODE_ENV,
  port: envVars.PORT,
  mongoose: {
    url: envVars.MONGODB_URL + (envVars.NODE_ENV === "test" ? "-test" : ""),
  },
  jwt: {
    secret: envVars.JWT_SECRET,
    expires: envVars.JWT_EXPIRES_DAY,
    accessExpirationMinutes: envVars.JWT_ACCESS_EXPIRATION_MINUTES,
    refreshExpirationDays: envVars.JWT_REFRESH_EXPIRATION_DAYS,
    resetPasswordExpirationMinutes: envVars.JWT_RESET_PASSWORD_EXPIRATION_MINUTES,
  },
  imgur: {
    client_id: envVars.IMGUR_CLIENTID,
    client_secret: envVars.IMGUR_CLIENT_SECRET,
    refresh_token: envVars.IMGUR_REFRESH_TOKEN,
    album_id: envVars.IMGUR_ALBUM_ID,
  },
  email: {
    smtp: {
      user: envVars.SMTP_USERNAME,
    },
    from: envVars.EMAIL_FROM,
  },
  google: {
    clientId: envVars.GOOGLE_CLIENT_ID,
    clientSecret: envVars.GOOGLE_CLIENT_SECRET,
    refreshToken: envVars.GOOGLE_REFRESH_TOKEN,
  },
  fb: {
    clientId: envVars.FACEBOOK_CLIENT_ID,
    clientSecret: envVars.FACEBOOK_CLIENT_SECRET,
  },
  linepay: {
    channelID: envVars.LINE_PAY_CHANNELID,
    secretKey: envVars.LINE_PAY_SECRET,
    version: envVars.LINE_PAY_VERSION,
    url: envVars.LINE_PAY_SITE
  },
  callback: envVars.NODE_ENV === "development" ?  envVars.CALLBACK_URL_DEV : envVars.CALLBACK_URL_PRD,
  frontEnd: envVars.NODE_ENV === "development" ? envVars.FRONTEND_URL_DEV : envVars.FRONTEND_URL_PRD,
  // 沒設的話：在 Vercel 上（它會設 VERCEL=1）預設前面有 1 層 proxy，其他地方預設 0
  trustProxy: envVars.TRUST_PROXY ?? (process.env.VERCEL ? 1 : 0),
};
