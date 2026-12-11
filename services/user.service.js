const httpStatus = require("http-status");
const uuid = require("uuid");
const { User } = require("../models");
const ApiError = require("../utils/ApiError");
const emailService = require("./email.service");
const config = require("../config/config");
const tokenService = require("./token.service");
const uploadImgur = require("./imgur.service");
/**
 * Create a user
 * @param {Object} userBody
 * @returns {Promise<User>}
 */
const createUser = async (userBody) => {
  const userData = await User.findOne({ email: userBody.email }).select(
    "+activeStatus +password"
  );
  // 已存在的帳號不覆寫密碼（否則別人重新註冊、本人點了驗證信，就會被接管）。
  // 唯一例外：未驗證帳號用同一組密碼重新註冊 = 重寄驗證信。忘記密碼走重設密碼流程。
  const isResend =
    userData?.activeStatus === "none" &&
    (await userData.isPasswordMatch(userBody.password));
  if (userData && !isResend) {
    throw new ApiError(httpStatus.BAD_REQUEST, "信箱已經註冊");
  }
  const activeCode = tokenService.generateVerifyCode(userBody.email);
  const mailObj = {
    subject: "[TaskBoard]帳號啟用確認信",
    to: userBody.email,
    text: `親愛用戶您好！點選連結即可啟用您的 TaskBoard 帳號，[${config.callback}/v1/auth/verify-email?code=${activeCode}] 為保障您的帳號安全，請在24小時內點選該連結`,
  };

  let user = userData;
  if (!userData) {
    userBody.name = `使用者${uuid.v1()}`;
    // 密碼由 model 的 pre('save') hook 雜湊，這裡不要再雜湊一次
    user = await User.create(userBody);
  }

  await emailService.sendEmail(mailObj);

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
  return User.findById(id).populate({
    path: "collect",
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
    {
      $lookup: {
        from: "users",
        localField: "collect.author",
        foreignField: "_id",
        as: "collect.author",
      },
    },
    {
      $unwind: "$collect.author",
    },
    {
      $replaceRoot: { newRoot: { $mergeObjects: ['$collect'] } },
    },
  ]);
  console.log("66666", task);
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
