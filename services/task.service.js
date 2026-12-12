const mongoose = require("mongoose");
const { Task, User } = require("../models");
const ApiError = require("../utils/ApiError");
const uploadImgur = require("./imgur.service");
const lookupPublicUser = require("../utils/lookupPublicUser");
const httpStatus = require("http-status");

/**
 * 把過了截止日還在招募中的任務標成已過期。
 * 排程（services/scheduling.js）會定時跑，但後端在 Vercel serverless 上排程不一定會執行，
 * 所以讀任務列表前也先跑一次，列表上的狀態才會是對的。
 */
const expireOverdueTasks = () =>
  Task.updateMany({ status: 0, expire: { $lte: new Date() } }, { $set: { status: 2 } });

// 讀列表前用：更新失敗只記 log，列表照常回（狀態晚一點由排程或下次讀取補上）
const expireOverdueTasksBeforeRead = () =>
  expireOverdueTasks().catch((err) => console.error("[expire] 更新過期任務失敗", err.message));

const getTask = async (req) => {
  await expireOverdueTasksBeforeRead();
  const { sortOrder, sortBy, city, keyword } = req.query;
  const pipeline = [];
  if (city !== undefined) {
    pipeline.push({
      $match: {
        city: { $eq: city },
      },
    });
  }
  if (keyword !== undefined) {
    pipeline.push({
      $match: {
        // 搜尋字當一般文字（跳脫正規表示式字元），並限制長度
        title: new RegExp(
          String(keyword).slice(0, 50).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
          "i"
        ),
      },
    });
  }
  // 只撈作者的 isVip：作者不存在的任務在分頁前就排除（下面完整的作者資料是分頁後才帶入）；
  // 沒有 isVip 欄位的舊帳號視同非 VIP
  pipeline.push(
    {
      $lookup: {
        from: "users",
        let: { authorId: "$author" },
        pipeline: [
          { $match: { $expr: { $eq: ["$_id", "$$authorId"] } } },
          { $project: { isVip: 1 } },
        ],
        as: "vipAuthor",
      },
    },
    { $match: { "vipAuthor.0": { $exists: true } } }
  );
  if (sortBy === "reward") {
    pipeline.push({
      $sort: {
        reward: sortOrder === "desc" ? -1 : 1,
        _id: -1,
      },
    });
  } else if (sortBy === "expire" && sortOrder === "asc") {
    pipeline.push({
      $sort: {
        expire: 1,
        reward: -1,
        _id: -1,
      },
    });
  } else {
    // 預設（時間新到舊，或看不懂的 sortBy）：招募中優先，其中 VIP 刊登的置頂
    pipeline.push(
      {
        $addFields: {
          vipRank: { $cond: [{ $in: [true, "$vipAuthor.isVip"] }, 1, 0] },
        },
      },
      {
        $sort: {
          status: 1,
          vipRank: -1,
          expire: -1,
          _id: -1,
        },
      },
      { $project: { vipRank: 0 } }
    );
  }
  // 公開列表不給申請人、被選上的人是誰（不用登入就能看）
  pipeline.push({ $project: { vipAuthor: 0, applicant: 0, staff: 0 } });
  // 分頁：有帶 limit 才分頁（每頁最多 50 筆），沒帶就回傳全部
  const limit = Math.min(parseInt(req.query.limit, 10) || 0, 50);
  if (limit > 0) {
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    pipeline.push({ $skip: (page - 1) * limit }, { $limit: limit });
  }
  // 排序、分頁完才帶入完整的作者資料，只處理這一頁的任務
  pipeline.push(...lookupPublicUser("author", "author"), {
    $unwind: {
      path: "$author",
    },
  });
  return Task.aggregate(pipeline);
};

const getUserTask = async (req) => {
  const userId = req.params?.userId;
  const status = req.body.status;
  const task = await User.find({ author: userId, status }).populate({
    path: "applicant",
    populate: { path: "applicant", select: "name avatar" },
  });

  return task;
};

const createTask = async (req) => {
  // 欄位已由 validation 白名單過濾（status、staff、applicant 等一律拒絕）
  const userBody = { ...req.body };
  if (!req.file) {
    throw new ApiError(httpStatus.BAD_REQUEST, "請上傳封面圖片");
  }
  userBody.cover = await uploadImgur(req.file.buffer);

  const user = req.user._id;
  userBody.author = user;
  const task = await Task.create(userBody);
  await User.findByIdAndUpdate(
    { _id: user },
    { $push: { createTaskList: task._id } }
  );
  return task;
};

const updateTask = async (req) => {
  const { taskId } = req.params;
  // 只能改自己刊登、還在招募中的任務；最後用條件更新，避免和選人同時發生
  const editable = { _id: taskId, author: req.user._id, status: 0 };
  const notEditable = new ApiError(httpStatus.BAD_REQUEST, "只能編輯自己刊登、還在招募中的任務");
  // 欄位已由 validation 白名單過濾；有換封面才上傳（先確認能改，別人不能拿這支上傳圖片）
  const update = { ...req.body };
  if (req.file) {
    if (!(await Task.exists(editable))) throw notEditable;
    update.cover = await uploadImgur(req.file.buffer);
  }
  const task = await Task.findOneAndUpdate(
    editable,
    update,
    { new: true, runValidators: true }
  );
  if (!task) throw notEditable;
  return task;
};

const applyTask = async (req) => {
  const taskId = req.params?.taskId;
  const user = req.user._id;
  const task = mongoose.isValidObjectId(taskId)
    ? await Task.findById(taskId).select("author")
    : null;
  if (!task) {
    throw new ApiError(httpStatus.NOT_FOUND, "找不到任務");
  }
  if (task.author.equals(user)) {
    throw new ApiError(httpStatus.BAD_REQUEST, "不能申請自己的任務");
  }
  const target = await User.findOne({
    $and: [{ _id: user }, { applyTaskList: { $in: [taskId] } }],
  });
  if (target) {
    throw new ApiError(httpStatus.BAD_REQUEST, "不能重複申請任務");
  }
  // 只能申請招募中、還沒過截止日的任務；用條件更新，檢查到寫入之間剛好被選人或過期也擋得住
  const updated = await Task.findOneAndUpdate(
    { _id: taskId, status: 0, expire: { $gt: new Date() } },
    { $addToSet: { applicant: user } }
  );
  if (!updated) {
    throw new ApiError(httpStatus.BAD_REQUEST, "任務已結束或已過期，不能申請");
  }
  await User.findByIdAndUpdate(
    { _id: user },
    { $addToSet: { applyTaskList: taskId } }
  );
};

const cancelApplyTask = async (req) => {
  const taskId = req.params?.taskId;
  const user = req.user._id;
  // 只有還在招募中（還沒選人）且自己有申請的任務能取消；被選上之後不能自己退出
  const updated = await Task.findOneAndUpdate(
    { _id: taskId, status: 0, applicant: user },
    { $pull: { applicant: user } }
  );
  if (!updated) {
    // 任務已結束（選人或過期）就不能取消；其他情況（任務被刪、兩邊紀錄不同步）照樣清掉自己的申請紀錄
    const task = await Task.findById(taskId).select("status");
    if (task && task.status !== 0) {
      throw new ApiError(httpStatus.BAD_REQUEST, "任務已結束，無法取消申請");
    }
  }
  await User.findByIdAndUpdate(
    { _id: user },
    { $pull: { applyTaskList: taskId } }
  );
};

const pickStaff = async (req) => {
  const taskId = req.params?.taskId;
  const staff = req.body.staff;
  // 只有刊登者能選人、只能選有申請的人、任務要還在進行中；用一次條件更新避免競態
  const updated = await Task.findOneAndUpdate(
    { _id: taskId, author: req.user._id, status: 0, applicant: staff },
    { staff, status: 1 }
  );
  if (updated) return;
  // 沒更新到：找出原因回對應的錯誤
  const task = await Task.findById(taskId);
  if (!task) {
    throw new ApiError(httpStatus.NOT_FOUND, "找不到任務");
  }
  if (!task.author.equals(req.user._id)) {
    throw new ApiError(httpStatus.FORBIDDEN, "只有刊登者可以選擇人選");
  }
  if (task.status !== 0) {
    throw new ApiError(httpStatus.BAD_REQUEST, "該任務已結束");
  }
  throw new ApiError(httpStatus.BAD_REQUEST, "只能選擇有申請的人");
};

const deleteTask = async (req) => {
  const taskId = req.params?.taskId;
  const user = req.user._id;
  // 只能刪自己刊登的任務
  const task = await Task.findOneAndDelete({ _id: taskId, author: user });
  if (!task) {
    throw new ApiError(httpStatus.BAD_REQUEST, "只能刪除自己刊登的任務");
  }
  await User.findByIdAndUpdate(
    { _id: user },
    { $pull: { createTaskList: taskId } }
  );
  return task;
};

const getUserCreateTaskList = async (req) => {
  await expireOverdueTasksBeforeRead();
  const userId = req.user._id;
  const task = await User.aggregate([
    {
      $match: {
        _id: { $eq: userId },
      },
    },
    {
      $lookup: {
        from: "tasks",
        localField: "createTaskList",
        foreignField: "_id",
        as: "taskList",
      },
    },
    {
      $unwind: "$taskList",
    },
    ...lookupPublicUser("taskList.applicant", "taskList.applicant"),
    ...lookupPublicUser("taskList.staff", "taskList.staff"),
    {
      $unwind: {
        path: "$taskList.staff",
        preserveNullAndEmptyArrays: true,
      },
    },
    // {
    //   $group: {
    //     _id: "$_id",
    //     taskList: { $push: "$taskList" },
    //   },
    // },
    {
      $replaceRoot: { newRoot: { $mergeObjects: ["$taskList"] } },
    },
  ]);
  return task ?? [];
};

const getUserApplyTaskList = async (req) => {
  await expireOverdueTasksBeforeRead();
  const userId = req.user._id;
  const task = await User.aggregate([
    {
      $match: {
        _id: { $eq: userId },
      },
    },
    {
      $lookup: {
        from: "tasks",
        localField: "applyTaskList",
        foreignField: "_id",
        as: "taskList",
      },
    },
    {
      $unwind: "$taskList",
    },
    ...lookupPublicUser("taskList.staff", "taskList.staff"),
    {
      // 和 createTaskList 一致：staff 是物件，不是陣列
      $unwind: {
        path: "$taskList.staff",
        preserveNullAndEmptyArrays: true,
      },
    },
    // contact 先帶進來，下面只留給被選上的人
    ...lookupPublicUser("taskList.author", "taskList.author", ["contact"]),
    {
      $unwind: "$taskList.author",
    },
    {
      // 只有被選上的人（staff）看得到刊登者的聯絡方式
      $set: {
        "taskList.author.contact": {
          $cond: [
            { $eq: ["$taskList.staff._id", userId] },
            "$taskList.author.contact",
            "$$REMOVE",
          ],
        },
      },
    },
    // {
    //   $group: {
    //     _id: "$_id",
    //     taskList: { $push: "$taskList" },
    //   },
    // },
    {
      $replaceRoot: { newRoot: { $mergeObjects: ["$taskList"] } },
    },
    // 申請人看不到其他申請人是誰；被選上的人只有自己是的時候才回傳（前端用來判斷有沒有被選上）（#21）
    { $project: { applicant: 0 } },
    {
      $set: {
        staff: { $cond: [{ $eq: ["$staff._id", userId] }, "$staff", "$$REMOVE"] },
      },
    },
  ]);

  return task ?? [];
};

module.exports = {
  expireOverdueTasks,
  getTask,
  getUserTask,
  createTask,
  updateTask,
  deleteTask,
  applyTask,
  cancelApplyTask,
  pickStaff,
  getUserCreateTaskList,
  getUserApplyTaskList,
};
