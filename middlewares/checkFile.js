const multer = require("multer");
const path = require("path");
const httpStatus = require("http-status");
const ApiError = require("../utils/ApiError");

const acceptFileType = [".jpg", ".png", ".jpeg"];
const acceptMimeType = ["image/jpeg", "image/png"];
const FORMAT_ERROR = "檔案格式錯誤，僅限上傳 jpg、jpeg 與 png 格式。";
const SIZE_ERROR = "圖片檔案過大，僅限 1MB 以下檔案。";

const upload = multer({
  limits: {
    fileSize: 1 * 1024 * 1024,
  },
  fileFilter(req, file, cb) {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!acceptFileType.includes(ext) || !acceptMimeType.includes(file.mimetype)) {
      return cb(new ApiError(httpStatus.BAD_REQUEST, FORMAT_ERROR));
    }
    return cb(null, true);
  },
});

// 副檔名和 mimetype 都是使用者送的，再看檔案開頭確認真的是 JPEG／PNG
const isImage = (buffer) =>
  buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ||
  buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

// 檔案太大等 multer 錯誤轉成 400，不然會變成 500
const single = (field) => (req, res, next) =>
  upload.single(field)(req, res, (err) => {
    if (err instanceof multer.MulterError) {
      const message = err.code === "LIMIT_FILE_SIZE" ? SIZE_ERROR : err.message;
      return next(new ApiError(httpStatus.BAD_REQUEST, message));
    }
    if (!err && req.file && !isImage(req.file.buffer)) {
      return next(new ApiError(httpStatus.BAD_REQUEST, FORMAT_ERROR));
    }
    return next(err);
  });

module.exports = { single };
