const httpStatus = require("http-status");
const uuid = require("uuid");
const { User } = require("../models");
const ApiError = require("../utils/ApiError");
const emailService = require("./email.service");
const config = require("../config/config");
const tokenService = require("./token.service");
const uploadImgur = require("./imgur.service");
const lookupPublicUser = require("../utils/lookupPublicUser");
/**
 * Create a user
 * @param {Object} userBody
 * @returns {Promise<User>}
 */
const createUser = async (userBody) => {
  const { email } = userBody;
  const userData = await User.findOne({ email }).select("+activeStatus");
  if (
    userData?.activeStatus === "normal" ||
    userData?.activeStatus === "both"
  ) {
    throw new ApiError(httpStatus.BAD_REQUEST, "信箱已經註冊");
  }
  // 註冊只填 email；密碼在驗證信連結的頁面設定，所以只有信箱主人能設密碼。
  // 未驗證（none）或第三方登入（third）的帳號再註冊一次 = 重寄驗證信。
  const activeCode = tokenService.generateVerifyCode(email);
  // new URL 會處理 frontEnd 結尾有沒有斜線
  const link = new URL("setPassword", config.frontEnd);
  link.searchParams.set("code", activeCode);
  const mailObj = {
    subject: "[TaskBoard]帳號啟用確認信",
    to: email,
    text: `親愛用戶您好！點選連結設定密碼，即可完成 TaskBoard 帳號註冊：[${link}] 為保障您的帳號安全，請在24小時內點選該連結`,
  };

  let user = userData;
  if (!user) {
    // schema 要求有密碼：先放沒人知道的隨機密碼，狀態是 none 也不能登入
    user = await User.create({
      email,
      name: `使用者${uuid.v1()}`,
      password: `${uuid.v4()}Aa1`,
      verifyMailSentAt: new Date(),
    });
  } else {
    // 同一個信箱一分鐘內只寄一封，避免被拿來灌爆別人信箱
    const cooldown = new Date(Date.now() - 60 * 1000);
    const claimed = await User.findOneAndUpdate(
      {
        _id: user._id,
        $or: [
          { verifyMailSentAt: { $exists: false } },
          { verifyMailSentAt: { $lt: cooldown } },
        ],
      },
      { verifyMailSentAt: new Date() }
    );
    if (!claimed) {
      throw new ApiError(httpStatus.TOO_MANY_REQUESTS, "驗證信已寄出，請一分鐘後再試");
    }
  }

  try {
    await emailService.sendEmail(mailObj);
  } catch (error) {
    // 沒寄出去就不算冷卻，讓使用者可以馬上重試
    await User.updateOne({ _id: user._id }, { $unset: { verifyMailSentAt: 1 } });
    throw error;
  }

  return user;
};

/**
 * Query for users
 * @param {Object} filter - Mongo filter
 * @param {Object} options - Query options
 * @param {string} [options.sortBy] - Sort option in the format: sortField:(desc|asc)
 * @param {number} [options.limit] - Maximum number of results per page (default = 10)
 * @param {number} [options.page] - Current page (default = 1)
 * @returns {Promise<QueryResult>}
 */
const queryUsers = async (filter, options) => {
  const users = await User.paginate(filter, options);
  return users;
};

/**
 * Get user by id
 * @param {ObjectId} id
 * @returns {Promise<User>}
 */
const getUserById = async (id) => {
  // return User.findOne({_id: id}).populate({
  //     path: "collect",
  //   })
  // 收藏的任務不帶申請人、被選上的人（同 #21 的公開列表）
  return User.findById(id).populate({
    path: "collect",
    select: "-applicant -staff",
  });
};

const getFavorite = async (req) => {
  const userId = req.user._id;
  const task = User.aggregate([
    {
      $match: {
        _id: { $eq: userId },
      },
    },
    {
      $lookup: {
        from: "tasks",
        localField: "collect",
        foreignField: "_id",
        as: "collect",
      },
    },
    {
      $unwind: "$collect",
    },
    ...lookupPublicUser("collect.author", "collect.author"),
    {
      $unwind: "$collect.author",
    },
    {
      $replaceRoot: { newRoot: { $mergeObjects: ['$collect'] } },
    },
    // 收藏的可能是別人的任務：不帶申請人、被選上的人
    { $project: { applicant: 0, staff: 0 } },
  ]);
  return task;
};

/**
 * check user emailVerified
 * @param {string} email
 * @returns {Boolean}
 */
const checkUserStatus = async (email) => {
  const result = await User.findOne({ email }).select("isEmailVerified");
  if (!result) {
    throw new ApiError(httpStatus.UNAUTHORIZED, "帳號或密碼錯誤");
  }
  return result;
};

/**
 * Get user by email
 * @param {string} email
 * @returns {Promise<User>}
 */
const getUserByEmail = async (email, field) => {
  return User.findOne({ email }).select(field);
};

/**
 * Update user by id
 * @param {ObjectId} userId
 * @param {Object} updateBody
 * @returns {Promise<User>}
 */
const updateUserById = async (req) => {
  const userId = req.user._id;
  const { name, contact } = req.body;
  // if (updateBody.email && (await User.isEmailTaken(updateBody.email, userId))) {
  //   throw new ApiError(httpStatus.BAD_REQUEST, "Email already taken");
  // }
  const update = {};
  if (name) update.name = name;
  if (contact) update.contact = contact;
  // 先上傳，失敗就整筆不更新
  if (req.file) update.avatar = await uploadImgur(req.file.buffer);
  await User.findByIdAndUpdate({ _id: userId }, update);
  const user = User.findById(userId);
  return user;
};

/**
 * Delete user by id
 * @param {ObjectId} userId
 * @returns {Promise<User>}
 */
const deleteUserById = async (userId) => {
  const user = await getUserById(userId);
  if (!user) {
    throw new ApiError(httpStatus.NOT_FOUND, "User not found");
  }
  await user.remove();
  return user;
};

module.exports = {
  createUser,
  queryUsers,
  getUserById,
  getFavorite,
  checkUserStatus,
  getUserByEmail,
  updateUserById,
  deleteUserById,
};
