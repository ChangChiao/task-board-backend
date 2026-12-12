const Joi = require("joi");
const { password, objectId } = require("./custom.validation");

const getUserById = {
  params: Joi.object().keys({
    userId: Joi.string().custom(objectId),
  }),
};

const updateUser = {
  body: Joi.object().keys({
    name: Joi.string(),
    contact: Joi.string(),
  }),
};

const deleteUser = {
  params: Joi.object().keys({
    userId: Joi.string().custom(objectId),
  }),
};

module.exports = {
  // getUser,
  getUserById,
  updateUser,
  deleteUser,
};
