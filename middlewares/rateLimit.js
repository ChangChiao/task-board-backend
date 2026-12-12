const mongoose = require("mongoose");
const httpStatus = require("http-status");
const ApiError = require("../utils/ApiError");

// 次數存在 Mongo：Vercel serverless 每個 instance 的記憶體各自獨立，存記憶體擋不住
const RateLimit = mongoose.model(
  "RateLimit",
  new mongoose.Schema({
    key: { type: String, required: true, unique: true },
    count: { type: Number, default: 0 },
    expireAt: { type: Date, required: true, expires: 0 }, // TTL：時間到 Mongo 自己刪
  })
);

// 先建好 unique index 再開始算：不然新的 collection 同時來幾個請求會各自 insert，次數被拆開
// 失敗不快取，下一個請求再試（不然 Mongo 一時連不上，這個 instance 之後的登入都會 500）
let indexesReady = null;
const ensureIndexes = () =>
  indexesReady ||
  (indexesReady = RateLimit.createIndexes().catch((err) => {
    indexesReady = null;
    throw err;
  }));

/** IPv6 一個家用網路通常就有整段 /64，用前 64 bits 當同一個人 */
const clientKey = (ip = "") => {
  if (!ip.includes(":") || ip.startsWith("::ffff:")) return ip.replace("::ffff:", "");
  const [head, tail = ""] = ip.split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const groups = ip.includes("::") ? [...h, ...Array(8 - h.length - t.length).fill("0"), ...t] : h;
  return `${groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":")}::/64`;
};

/**
 * 同一個 IP 對同一個路由，每 windowMs 最多 max 次，超過回 429。
 * 固定時間窗：剛好跨過時間窗邊界時，短時間內最多可以到 2 倍。
 * onlyFailures：只算失敗的請求（登入成功不扣次數）。
 */
const rateLimit = ({ windowMs, max, message, onlyFailures = false }) => async (req, res, next) => {
  try {
    await ensureIndexes();
    const bucket = Math.floor(Date.now() / windowMs);
    // 用宣告的路由而不是網址：/Login、/login/ 都會進同一個 handler，不能各算各的
    const key = `${clientKey(req.ip)} ${req.baseUrl.toLowerCase()}${req.route.path} ${bucket}`;
    const resetAt = (bucket + 1) * windowMs;
    const bump = () =>
      RateLimit.findOneAndUpdate(
        { key },
        { $inc: { count: 1 }, $setOnInsert: { expireAt: new Date(resetAt) } },
        { upsert: true, new: true }
      );
    // 同時兩個請求都 upsert 新 key 時，其中一個會撞 unique index，重試一次就會變成 $inc
    const hit = await bump().catch((err) => (err.code === 11000 ? bump() : Promise.reject(err)));
    if (hit.count > max) {
      res.set("Retry-After", String(Math.ceil((resetAt - Date.now()) / 1000)));
      return next(new ApiError(httpStatus.TOO_MANY_REQUESTS, message));
    }
    if (onlyFailures) {
      // 只算 4xx（打錯密碼之類）；成功和 5xx 退回次數。要在送出回應前做完：Vercel 送出回應後可能就凍結了
      const end = res.end.bind(res);
      res.end = (...args) => {
        if (res.statusCode >= 400 && res.statusCode < 500) return end(...args);
        // 最多等 1 秒：Mongo 卡住時寧可這次不退，也不要讓已經成功的登入一直轉圈
        const refund = RateLimit.updateOne({ key }, { $inc: { count: -1 } }).catch(() => {});
        Promise.race([refund, new Promise((r) => setTimeout(r, 1000))]).finally(() => end(...args));
        return res;
      };
    }
    return next();
  } catch (err) {
    return next(err);
  }
};

module.exports = rateLimit;
module.exports.clientKey = clientKey;
