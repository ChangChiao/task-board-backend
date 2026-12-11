const uuid = require("uuid");
const bcrypt = require("bcrypt");
const config = require("../config/config");
const { User } = require("../models");
const { generateToken } = require("./token.service");

const thirdPartyRedirect = (user, res) => {
  const token = generateToken(user, res);
  let path = `${config.frontEnd}?token=${token}`;
  res.cookie("token", token, {
    httpOnly: false,
    path: "/",
    sameSite: process.env.NODE_ENV === 'production' ? "none" : "lax",
    maxAge: 8640000,
    secure: process.env.NODE_ENV === 'production',
    // domain:
    //   process.env.NODE_ENV === "development"
    //     ? "http://localhost:3000"
    //     : ".vercel.app",
  });
  // res.cookie("token", token , {httpOnly: false, secure: false});
  res.redirect(path);
};

const thirdPartySignIn = async (thirdPartyName, data, res) => {
  const { id, email, name, picture } = data;
  const thirdPartyKey = `${thirdPartyName}Id`;
  // 沒有 email 時 findOne({ email: undefined }) 會變成 findOne({})，抓到任意使用者
  if (!email) {
    return res.redirect(`${config.frontEnd}?error=email_required`);
  }

  let userExisted = await User.findOne({ email }).select(
    `+${thirdPartyKey} +activeStatus`
  );
  let user = userExisted;
  if (!userExisted) {
    const randomPassword = uuid.v4();
    const password = await bcrypt.hash(randomPassword, 12);
    const newUserData = {
      email,
      name,
      avatar: picture,
      password,
      activeStatus: "third",
      [`${thirdPartyKey}`]: id,
    };
    user = await User.create(newUserData);
  } else {
    const userStatus = {};
    if (userExisted.activeStatus === "none") {
      // 第三方登入證明了信箱擁有權；原本未驗證的密碼可能是別人設的，換成隨機的
      userStatus.activeStatus = "third";
      userStatus.password = await bcrypt.hash(uuid.v4(), 12);
    } else if (userExisted.activeStatus === "normal") {
      userStatus.activeStatus = "both";
    }
    userStatus[thirdPartyKey] = id;
    await User.updateOne({ email }, userStatus);
  }

  thirdPartyRedirect(user, res);
};

module.exports = {
  thirdPartySignIn,
};
