// 帶入使用者資料時只給公開欄位（白名單）；aggregation 不吃 schema 的 select:false，用黑名單容易漏。
// 用 localField/foreignField（走 _id 索引，各版本 MongoDB 都支援），再用 $map 只留白名單欄位。
// 回傳兩個 stage，呼叫端要展開：...lookupPublicUser(...)
const lookupPublicUser = (localField, as, extraFields = []) => {
  const fields = ["_id", "name", "avatar", "isVip", ...extraFields];
  return [
    { $lookup: { from: "users", localField, foreignField: "_id", as } },
    {
      $addFields: {
        [as]: {
          $map: {
            input: `$${as}`,
            as: "u",
            in: Object.fromEntries(fields.map((f) => [f, `$$u.${f}`])),
          },
        },
      },
    },
  ];
};

module.exports = lookupPublicUser;
