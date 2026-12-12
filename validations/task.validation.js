const Joi = require("joi");

// 新增任務：只收這些欄位（status、staff、applicant 等一律拒絕）；封面是必填的檔案，在 service 檢查
const addTask = {
  body: Joi.object().keys({
    title: Joi.string().trim().min(1).max(100).required(),
    description: Joi.string().trim().min(1).max(2000).required(),
    reward: Joi.number().positive().max(99999999).required(),
    unit: Joi.number().valid(0, 1).required(),
    expire: Joi.date().greater("now").required(),
    city: Joi.string().allow("").required(), // 全台 = 空字串
  }),
};

// 編輯任務：只能改這些欄位（其他像 status、staff、applicant 一律拒絕）；封面是選填的檔案
const updateTask = {
  params: Joi.object().keys({
    taskId: Joi.string().hex().length(24).required(),
  }),
  body: Joi.object().keys({
    title: Joi.string().trim().min(1).max(100),
    description: Joi.string().trim().min(1).max(2000),
    reward: Joi.number().positive().max(99999999),
    unit: Joi.number().valid(0, 1),
    expire: Joi.date().greater("now"),
    city: Joi.string().allow(""), // 全台 = 空字串
  }),
};

const pickStaff = {
  body: Joi.object().keys({
    staff: Joi.string().required(),
  }),
}

const getUserTask = {
  body: Joi.object().keys({
    status: Joi.number(),
  }),
}
module.exports = {
    addTask,
    updateTask,
    pickStaff,
    getUserTask
};
