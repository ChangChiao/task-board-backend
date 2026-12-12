const config = require("../config/config");
const hmacSHA256 = require("crypto-js/hmac-sha256");
const Base64 = require("crypto-js/enc-base64");
const { Order } = require("../models");
const User = require("../models/user.model");
const { default: axios } = require("axios");
const mongoose = require("mongoose");
const httpStatus = require("http-status");
const ApiError = require("../utils/ApiError");

const orders = {
  amount: 299,
  currency: "TWD",
  packages: [
    {
      id: "vip",
      amount: 299,
      products: [
        {
          name: "vip",
          quantity: 1,
          price: 299,
        },
      ],
    },
  ],
};

const createSignature = (uri, linePayBody) => {
  const nonce = Date.now();
  const encrypt = `${config.linepay.secretKey}/${
    config.linepay.version
  }${uri}${JSON.stringify(linePayBody)}${nonce}`;
  const signature = Base64.stringify(
    hmacSHA256(encrypt, config.linepay.secretKey)
  );
  const headers = {
    "Content-Type": "application/json",
    "X-LINE-ChannelId": config.linepay.channelID,
    "X-LINE-Authorization-Nonce": nonce,
    "X-LINE-Authorization": signature,
  };
  return headers;
};

const createOrder = async (req, res) => {
  const orderObj = { ...orders, currency: "TWD" };
  const timeStamp = Date.now();
  orderObj.user = req.user._id;
  orderObj.TimeStamp = timeStamp;
  orderObj.MerchantOrderNo = timeStamp;
  orderObj.Amt = orderObj.amount;
  const newOrder = await Order.create(orderObj);
  orderObj.orderId = newOrder._id;
  delete orderObj.user;
  delete orderObj.Amt;
  delete orderObj.MerchantOrderNo;
  delete orderObj.TimeStamp;
  const reqBody = {
    ...orderObj,
    redirectUrls: {
      confirmUrl: config.callback + "/v1/linePay/confirm",
      cancelUrl: config.callback + "/v1/linePay/cancel",
    },
  };
  const uri = "/payments/request";

  const url = `${config.linepay.url}/${config.linepay.version}${uri}`;

  const headers = createSignature(uri, reqBody);
  // console.log("reqBody", reqBody);
  // transactionId 是 19 位數，超過 JS number 的精度：先拿原始字串取出來，不能讓 axios 轉成 number
  const raw = await axios.post(url, reqBody, { headers, transformResponse: [(data) => data] });
  const data = JSON.parse(raw.data);
  const transactionId = String(raw.data).match(/"transactionId"\s*:\s*"?(\d+)/)?.[1];
  // 只記結果代碼：完整回應裡有付款網址和 token
  console.log("[linepay] request", data?.returnCode, transactionId);
  if (data?.returnCode === "0000" && transactionId) {
    // 記下這筆訂單的交易編號，付款確認時只認這一筆
    await Order.updateOne({ _id: newOrder._id }, { transactionId });
    return data?.info?.paymentUrl.web;
    // res.redirect(linePayRes?.data?.info?.paymentUrl.web);
  }
  return null;
};

const confirmOrder = async (req) => {
  const { transactionId, orderId } = req.query;
  // LINE Pay 導回來的網址任何人都打得到：只認還沒付款的訂單，而且要 LINE Pay 確認付款成功才給 VIP
  if (!/^\d+$/.test(String(transactionId)) || !mongoose.isValidObjectId(orderId)) {
    throw new ApiError(httpStatus.BAD_REQUEST, "付款資料錯誤");
  }
  // 交易編號要和建單時 LINE Pay 給的一樣，才去 LINE Pay 確認（確認就會扣款，不能拿別人的交易來扣）
  const order = await Order.findOne({ _id: orderId, orderStatus: 2, transactionId: String(transactionId) });
  if (!order) {
    throw new ApiError(httpStatus.BAD_REQUEST, "找不到待付款的訂單");
  }
  // 付款途中刪了帳號：不要去 LINE Pay 確認（確認就會扣款），讓這筆交易自己過期
  // 訊息不說有沒有扣款：確認途中才刪帳號的訂單（見下面 userDeleted）也會走到這裡，那種已經扣了
  if (!order.user) {
    throw new ApiError(httpStatus.BAD_REQUEST, "帳號已不存在");
  }
  const uri = `/payments/${transactionId}/confirm`;
  const linePayBody = {
    amount: order.Amt,
    currency: "TWD",
  };

  const headers = createSignature(uri, linePayBody);
  const url = `${config.linepay.url}/${config.linepay.version}${uri}`;
  let result;
  try {
    result = (await axios.post(url, linePayBody, { headers })).data;
  } catch (err) {
    // ponytail: LINE Pay 可能已經扣款但沒回應到，訂單會停在處理中；先記 log 人工對帳，之後再接 payment-details API 自動補
    console.error("[linepay] confirm 沒有回應，請到 LINE Pay 後台對帳", { orderId: String(order._id), transactionId });
    throw err;
  }
  // 交易要是這筆訂單的；失敗就不動訂單（可能是別人亂打的網址，不能讓它把真的訂單弄成失敗）
  if (result?.returnCode !== "0000" || String(result?.info?.orderId) !== String(order._id)) {
    // 交易編號已比對過，這裡失敗可能是上次已扣款但沒回應到（重試時 LINE Pay 會說已確認）：都記 log 人工對帳
    // ponytail: 之後可改成失敗時查 LINE Pay payment-details API，確定已扣款就自動補 VIP
    console.error("[linepay] confirm 失敗，請到 LINE Pay 後台對帳", {
      orderId: String(order._id),
      transactionId,
      returnCode: result?.returnCode,
      linePayOrderId: result?.info?.orderId,
    });
    // 不回傳 info：可能是別筆訂單的交易資料
    return result?.returnCode === "0000"
      ? { returnCode: "orderMismatch", returnMessage: "交易和訂單不符" }
      : { returnCode: result?.returnCode, returnMessage: result?.returnMessage };
  }
  // 先給 VIP（重複做也沒關係）再把訂單標成已付款：中途失敗時訂單還是處理中，log 裡找得到
  try {
    const user = await User.findByIdAndUpdate(order.user._id, { isVip: true });
    if (!user) {
      // 確認期間帳號被刪了：錢已經扣了但沒有人可以給 VIP，訂單留在處理中等人工退款
      console.error("[linepay] 已扣款但帳號已刪除，請退款", { orderId: String(order._id), transactionId });
      return { returnCode: "userDeleted", returnMessage: "帳號已不存在" };
    }
    await Order.updateOne({ _id: order._id, orderStatus: 2 }, { orderStatus: 0 });
  } catch (err) {
    console.error("[linepay] 已扣款但寫入失敗，請手動補 VIP／訂單狀態", { orderId: String(order._id), transactionId });
    throw err;
  }
  return result;
};

module.exports = {
  orders,
  createOrder,
  confirmOrder,
};
