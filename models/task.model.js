const mongoose = require("mongoose");

const taskSchema = new mongoose.Schema({
  author: {
    type: mongoose.Schema.ObjectId,
    required: true,
  },
  description: {
    type: String,
    required: true,
  },
  title: {
    type: String,
    required: true,
  },
  reward: {
    type: Number,
    required: true,
  },
  unit:{
    type: Number,
    enum: [0, 1], //0每次 1每小時
    default: 0
  },
  status:{
    type: Number,
    default: 0,
    enum: [0, 1, 2] //0 進行中 1已結束 2已過期
  },
  city:{
    type: String,
    default: 'Taipei',
  },
  cover:{
    type: String,
    default: 'https://i.imgur.com/gA5JWK5.png',
  },
  expire: {
    type: Date,
    default: Date.now,
  },
  applicant:{
    type: [{
      type:mongoose.Schema.ObjectId,
      ref:'User'
    }],
    default: [],
    validate: {
      validator: function(){
        return !(this.applicant.length >= 3)
      },
      message: `已經超過三個人申請`
    },
  },
  staff:{
    type: mongoose.Schema.ObjectId,
    ref:'User',
  }
}, {
  versionKey: false,
});

taskSchema.pre(/^find/, function (next) {
  // this.populate({
  //   path: 'applicant staff',
  //   select: '_id name avatar isVip',
  // })
  // this.populate('applicant');
  // this.populate('staff','_id name avatar isVip');
  next()
})


// 過期檢查（expireOverdueTasks）每次讀列表都會跑：用 index 找招募中、已過截止日的任務
taskSchema.index({ status: 1, expire: 1 });

const Task = mongoose.model("Task", taskSchema);
module.exports = Task;