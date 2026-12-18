const { Server } = require("socket.io");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const ChatRoom = require("../models/chatRoom.model");
const User = require("../models/user.model");
const config = require("../config/config");
const logger = require("../config/logger");
const { tokenTypes } = require("../config/tokens");

const NOT_MEMBER_MESSAGE = "無法進入這個聊天室";
const CHAT_UNAVAILABLE_MESSAGE = "聊天室暫時無法連線，請稍後再試";
module.exports = function (server) {
  const io = new Server(server, {
    path: "/socket.io/",
    cors: {
      origin: "*",
    },
  });

  const getHistory = async (room, lastTime) => {
    let msgList = [];
    if (lastTime) {
      const [queryResult] = await ChatRoom.aggregate([
        { $match: { $expr: { $eq: ["$_id", { $toObjectId: room }] } } },
        {
          $project: {
            messages: 1,
          },
        },
        {
          $project: {
            messages: {
              $slice: [
                {
                  $filter: {
                    input: "$messages",
                    as: "item",
                    cond: {
                      $lt: ["$$item.createdAt", new Date(lastTime)],
                    },
                  },
                },
                30,
              ],
            },
          },
        },
      ]);
      msgList = queryResult?.messages ?? [];
    } else {
      msgList = await ChatRoom.find(
        { _id: room },
        { messages: { $slice: -30 } }
      );
      msgList = msgList[0]?.messages;
    }
    return msgList;
  };

  //驗證token
  io.of("/chat")
    .use((socket, next) => {
      const token = socket.handshake.auth?.token;
      if (!token) {
        return next(new Error("請重新登入"));
      }
      jwt.verify(token, config.jwt.secret, async (err, decoded) => {
        // 只接受 access token，同 passport jwtVerify
        if (err || decoded.type !== tokenTypes.ACCESS) {
          return next(new Error("請重新登入"));
        }
        // 只能進自己是成員的聊天室；room 格式不對也直接拒絕（不然查詢會丟錯讓伺服器當掉）
        const room = socket.handshake.query?.room;
        try {
          // 帳號被刪掉但 token 還沒過期的人也不能進
          const isMember =
            typeof room === "string" &&
            mongoose.isValidObjectId(room) &&
            (await User.exists({ _id: decoded.id })) &&
            (await ChatRoom.exists({ _id: room, members: decoded.id }));
          if (!isMember) return next(new Error(NOT_MEMBER_MESSAGE));
        } catch (error) {
          // 資料庫暫時有問題，不是沒有權限：用不同訊息，前端才不會把視窗關掉
          logger.error(error);
          return next(new Error(CHAT_UNAVAILABLE_MESSAGE));
        }
        socket.decoded = decoded;
        socket.room = room;
        next();
      });
    }) //建立連接
    .on("connection", async (socket) => {
      const { room } = socket;
      const userId = socket.decoded.id;
      // async handler 丟錯不能變成 unhandledRejection（會讓整個伺服器結束）
      const safe =
        (handler) =>
        async (...args) => {
          try {
            await handler(...args);
          } catch (error) {
            logger.error(error);
            // 用 chatError，不用 error：前端收到 error 會導回首頁
            socket.emit("chatError", "聊天室發生錯誤，請稍後再試");
          }
        };
      socket.join(room);

      await safe(async () => {
        socket.emit("history", await getHistory(room));
      })();

      socket.use(([event, payload], next) => {
        if (payload?.message?.length > 100) {
          return next(new Error("您輸入的內容過長"));
        }
        next();
      });

      // 監聽 client發來的訊息
      socket.on(
        "chatMessage",
        safe(async (msg) => {
          const message = msg?.message;
          if (typeof message !== "string" || !message.trim()) return;
          const createdAt = new Date().toISOString();
          await ChatRoom.findByIdAndUpdate(room, {
            $push: { messages: { sender: userId, message, createdAt } },
          });
          //針對該房間廣播訊息
          io.of("/chat")
            .to(room)
            .emit("chatMessage", { message, sender: userId, createdAt });
        })
      );
      //使用者輸入中
      socket.on("typing", (boolean) => {
        socket.broadcast.in(room).emit("typing", boolean);
      });
      //歷史訊息
      socket.on(
        "history",
        safe(async (info) => {
          const lastTime = info?.lastTime;
          if (lastTime && Number.isNaN(new Date(lastTime).getTime())) {
            socket.emit("chatError", "聊天室發生錯誤，請稍後再試");
            return;
          }
          const historyMsgList = await getHistory(room, lastTime);
          socket.emit("history", historyMsgList);
        })
      );
      socket.on("leaveRoom", () => {
        socket.leave(room);
      });
      //錯誤處理
      socket.on("error", (err) => {
        socket.emit("error", err.message);
      });
    });

  io.of("/chat").on("connect_error", (err) => {
    console.log(`connect_error due to ${err.message}`);
  });

  return io;
};
