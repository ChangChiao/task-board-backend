const { ImgurClient } = require("imgur");
const httpStatus = require("http-status");
const config = require("../config/config");
const ApiError = require("../utils/ApiError");

/**
 * 上傳圖片到 imgur 相簿，回傳圖片網址
 * @param {Buffer} buffer - multer 的 req.file.buffer
 * @returns {Promise<string>}
 */
const uploadImgur = async (buffer) => {
  const client = new ImgurClient({
    clientId: config.imgur.client_id,
    clientSecret: config.imgur.client_secret,
    refreshToken: config.imgur.refresh_token,
  });
  let response;
  try {
    response = await client.upload({
      image: buffer.toString("base64"),
      type: "base64",
      album: config.imgur.album_id,
    });
  } catch (error) {
    response = undefined; // 網路錯誤時 imgur client 可能直接 throw
  }
  if (response?.status !== 200 || !response?.data?.link) {
    throw new ApiError(httpStatus.SERVICE_UNAVAILABLE, "服務異常，請再試一次");
  }
  return response.data.link;
};

module.exports = uploadImgur;
