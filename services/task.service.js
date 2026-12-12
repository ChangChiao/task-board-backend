const { Task, User } = require("../models");
const ApiError = require("../utils/ApiError");
const uploadImgur = require("./imgur.service");
const httpStatus = require("http-status");

const getTask = async (req) => {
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
        title: new RegExp(keyword, "i"),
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
  pipeline.push({ $project: { vipAuthor: 0 } });
  // 分頁：有帶 limit 才分頁（每頁最多 50 筆），沒帶就回傳全部
  const limit = Math.min(parseInt(req.query.limit, 10) || 0, 50);
  if (limit > 0) {
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    pipeline.push({ $skip: (page - 1) * limit }, { $limit: limit });
  }
  // 排序、分頁完才帶入完整的作者資料，只處理這一頁的任務
  pipeline.push(
    {
      $lookup: {
        from: "users",
        localField: "author",
        foreignField: "_id",
        as: "author",
      },
    },
    {
      $unwind: {
        path: "$author",
      },
    },
    {
      $project: {
        "author.contact": 0,
        "author.email": 0,
        "author.password": 0,
        "author.activeStatus": 0,
        "author.googleId": 0,
        "author.createTaskList": 0,
      },
    }
  );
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
  const userBody = req.body;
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
  const taskAuthor = await Task.findById(taskId).select("author");
  if (taskAuthor.author.toString() === user.toString()) {
    throw new ApiError(httpStatus.BAD_REQUEST, "不能申請自己的任務");
  }
  const target = await User.findOne({
    $and: [{ _id: user }, { applyTaskList: { $in: [taskId] } }],
  });
  if (target) {
    throw new ApiError(httpStatus.BAD_REQUEST, "不能重複申請任務");
  }
  await User.findByIdAndUpdate(
    { _id: user },
    { $push: { applyTaskList: taskId } }
  );
  await Task.findByIdAndUpdate({ _id: taskId }, { $push: { applicant: user } });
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
  const task = await Task.findByIdAndDelete(taskId);
  await User.findByIdAndUpdate(
    { _id: user },
    { $pull: { createTaskList: taskId } }
  );
  return task;
};

const getUserCreateTaskList = async (req) => {
  const userId = req.user._id;
  console.log("userId", userId)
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
    {
      $lookup: {
        from: "users",
        localField: "taskList.applicant",
        foreignField: "_id",
        as: "taskList.applicant",
      },
    },
    {
      $project: {
        "taskList.applicant.contact": 0,
        "taskList.applicant.email": 0,
        "taskList.applicant.password": 0,
        "taskList.applicant.activeStatus": 0,
        "taskList.applicant.googleId": 0,
        "taskList.applicant.createTaskList": 0,
      },
    },
    {
      $lookup: {
        from: "users",
        localField: "taskList.staff",
        foreignField: "_id",
        as: "taskList.staff",
      },
    },
    {
      $unwind:{
        "path": "$taskList.staff",
        "preserveNullAndEmptyArrays": true
      }
    },
    {
      $project: {
        "taskList.staff.contact": 0,
        "taskList.staff.email": 0,
        "taskList.staff.password": 0,
        "taskList.staff.activeStatus": 0,
        "taskList.staff.googleId": 0,
        "taskList.staff.createTaskList": 0,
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
    {
      $lookup: {
        from: "users",
        localField: "taskList.staff",
        foreignField: "_id",
        as: "taskList.staff",
      },
    },
    {
      // 和 createTaskList 一致：staff 是物件，不是陣列
      $unwind: {
        path: "$taskList.staff",
        preserveNullAndEmptyArrays: true,
      },
    },
    {
      $project: {
        "taskList.staff.contact": 0,
        "taskList.staff.email": 0,
        "taskList.staff.password": 0,
        "taskList.staff.activeStatus": 0,
        "taskList.staff.googleId": 0,
        "taskList.staff.createTaskList": 0,
      },
    },
    {
      $lookup: {
        from: "users",
        localField: "taskList.author",
        foreignField: "_id",
        as: "taskList.author",
      },
    },
    {
      $unwind: "$taskList.author",
    },
    {
      $project: {
        "taskList.author.email": 0,
        "taskList.author.password": 0,
        "taskList.author.activeStatus": 0,
        "taskList.author.googleId": 0,
        "taskList.author.createTaskList": 0,
      },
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
  ]);

  return task ?? [];
};

module.exports = {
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
