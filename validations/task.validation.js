const Joi = require("joi");

const addTask = {
  body: Joi.object().keys({
    title: Joi.string().required(),
    description: Joi.string().required(),
    reward: Joi.string().required(),
    unit:  Joi.string().required(),
    expire: Joi.string().required(),
    cover: Joi.any().required(),
    city: Joi.string().required(),
  }),
};

// 編輯任務：只能改這些欄位（其他像 status、staff、applicant 一律拒絕）；封面是選填的檔案
const updateTask = {
  params: Joi.object().keys({
    taskId: Joi.string().hex().length(24).required(),
  }),
  body: Joi.object().keys({
    title: Joi.string().trim().min(1),
    description: Joi.string().trim().min(1),
    reward: Joi.number().positive(),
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
