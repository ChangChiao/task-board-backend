const express = require('express');
const auth = require('../middlewares/auth');
const linepayController = require('../controllers/linepay.controller');

const router = express.Router();

router
  .route('/')
  .post(auth(), linepayController.createOrder)


router
.route('/confirm')
.get(linepayController.confirmOrder)

// 使用者在 LINE Pay 按取消：沒有扣款，導回前端告訴他已取消
router.get('/cancel', linepayController.cancelOrder)

module.exports = router;