package cn.xiaoju.ledger.vip;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.annotation.JsonIgnore;

/** 微信商户支付边界。支付渠道只负责交易，权益均由订单服务决定。 */
public interface PaymentGateway {
    // 旧虚拟支付的正式、沙箱订单分别为 0、1。主动查单和回调只处理本渠道。
    int WECHAT_PAY = 2;
    int PAYMENT_WINDOW_MINUTES = 15;

    /** 收银台只需五个公开字段。私钥、商户密钥和 OpenID 均不返回客户端。 */
    record Parameters(String timeStamp, String nonceStr, @JsonProperty("package") String packageVal,
                      String signType, String paySign) {}
    enum Result { PENDING, PAID, CLOSED, REFUNDED }
    record Receipt(String orderNo, String tradeNo, int totalFen, Result result, @JsonIgnore String payerId) {
        @Override public String toString() { return "Receipt[" + result + "]"; }
    }

    boolean accepting();
    boolean iosAvailable();
    String verify(String account, String code);
    Parameters prepay(VipMapper.Order order, String openId);
    Receipt query(VipMapper.Order order, boolean expired);
}
