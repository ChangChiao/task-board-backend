const { Server } = require("socket.io");
const jwt = require("jsonwebtoken");
const ChatRoom = require("../models/chatRoom.model");
const User = require("../models/user.model");
const config = require("../config/config");
const { tokenTypes } = require("../config/tokens");
module.exports = function (server) {
  const io = new Server(server, {
    path: "/socket.io/",
    cors: {
      origin: "*",
    },
  });

  const getUserId = async (token) => {
    const decodedToken = await new Promise((resolve, reject) => {
      jwt.verify(token, process.env.JWT_SECRET, (error, payload) => {
        error ? reject(error) : resolve(payload);
      });
    });
    if (decodedToken.type !== tokenTypes.ACCESS) return undefined;
    const currentUser = await User.findById(decodedToken.id);
    return currentUser?._id;
  };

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
      msgList = queryResult.messages;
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
      console.log("socket--token", token);
      if (!token) {
        return next(new Error("請重新登入"));
      }
      console.log("next----");
      jwt.verify(token, config.jwt.secret, (err, decoded) => {
        // 只接受 access token，同 passport jwtVerify
        if (err || decoded.type !== tokenTypes.ACCESS) {
          return next(new Error("請重新登入"));
        }
        socket.decoded = decoded;
        next();
      });
    }) //建立連接
    .on("connection", async (socket) => {
      const room = socket.handshake.query?.room;
      const token = socket.handshake.auth?.token;
      console.log("connection----", room);
      room && socket.join(room);
      let userId = await getUserId(token);
      userId = userId && userId.toString();
      const clients = io
        .of("/chat")
        .adapter.rooms.get("62863bf54025f20e3d376b34");
      // console.log('io.sockets.adapter.rooms', io.of('/chat').adapter.rooms);
      // console.log('io.sockets.adapter.rooms.has(roomIdentifier)', io.of('/chat').adapter.rooms.has('62863bf54025f20e3d376b34'));
      console.log("clients", clients);

      const msgList = await getHistory(room);
      socket.emit("history", msgList);

      socket.use(([event, payload], next) => {
        console.log("payload", payload);
        if (payload?.message?.length > 100) {
          return next(new Error("您輸入的內容過長"));
        }
        next();
      });

      // 監聽 client發來的訊息
      socket.on("chatMessage", async (msg) => {
        const { message } = msg;
        const createdAt = new Date().toISOString();
        await ChatRoom.findByIdAndUpdate(room, {
          $push: { messages: { sender: userId, message, createdAt } },
        });
        //針對該房間廣播訊息
        io.of("/chat")
          .to(room)
          .emit("chatMessage", { message, sender: userId, createdAt });
        console.log("userInfo", room, userId);
        console.log(`傳來的訊息`, msg);
      });
      //使用者輸入中
      socket.on("typing", (boolean) => {
        socket.broadcast.in(room).emit("typing", boolean);
      });
      //歷史訊息
      socket.on("history", async (info) => {
        const { lastTime } = info;
        const historyMsgList = await getHistory(room, lastTime);
        socket.emit("history", historyMsgList);
      });
      socket.on("leaveRoom", (room) => {
        console.log("leaveRoom~~~", room);
        socket.leave(room);
      });
      //錯誤處理
      socket.on("error", (err) => {
        socket.emit("error", err.message);
      });
      //斷開連接
      socket.on("disconnect", (socket) => {
        console.log("socket-disconnect", socket);
      });
    });

  io.of("/chat").on("connect_error", (err) => {
    console.log(`connect_error due to ${err.message}`);
  });

  return io;
};
