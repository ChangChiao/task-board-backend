const config = require("../config/config");
const Agenda = require("agenda");
const { expireOverdueTasks } = require("./task.service");

const agenda = new Agenda({
  db: {
    address: config.mongoose.url,
  },
});

// 讀任務列表時也會檢查（見 expireOverdueTasks），這裡是讓沒人讀的時候狀態也會更新
agenda.define("expired task", async () => {
  const { modifiedCount } = await expireOverdueTasks();
  console.log("[agenda] expired task", modifiedCount);
});

agenda.on("ready", async () => {
  console.log("connected");
});

(async function () {
  await agenda.start();
  await agenda.every("10 minutes", "expired task");
})();

module.exports = agenda;
