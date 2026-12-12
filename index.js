const mongoose = require("mongoose");
const app = require("./app");
const http = require("http");
const config = require("./config/config");
const logger = require("./config/logger");
const socket = require("./services/socket.service");

// app.set('socketio', io);
const server = http.createServer(app);
let io;
mongoose.connect(config.mongoose.url).then(() => {
  io = socket(server);
  logger.info("Connected to MongoDB");
  server.listen(config.port, () => {
    logger.info(`Listening to port ${config.port}`);
  });
});

require("./config/passport");
const agenda = require("./services/scheduling");

// 關機：排程、socket.io（會一起關 HTTP server）、MongoDB 都關掉才結束；只關 server 的話其他連線會讓程式一直不結束
let shuttingDown = false;
const shutdown = async (code) => {
  if (shuttingDown) return;
  shuttingDown = true;
  // 有連線一直不斷的話，10 秒後強制結束
  setTimeout(() => process.exit(code), 10000).unref();
  try {
    await agenda.stop();
    await new Promise((resolve) => (io ? io.close(() => resolve()) : server.close(() => resolve())));
    await mongoose.disconnect();
    logger.info("Server closed");
  } catch (error) {
    logger.error(error);
  }
  process.exit(code);
};

const unexpectedErrorHandler = (error) => {
  logger.error(error);
  shutdown(1);
};

process.on("uncaughtException", unexpectedErrorHandler);
process.on("unhandledRejection", unexpectedErrorHandler);

["SIGTERM", "SIGINT"].forEach((signal) =>
  process.on(signal, () => {
    logger.info(`${signal} received`);
    shutdown(0);
  })
);
