package cn.xiaoju.ledger.vip;

import cn.xiaoju.ledger.api.ApiException;
import cn.xiaoju.ledger.merchant.MerchantPayment;
import cn.xiaoju.ledger.merchant.MerchantSettings;
import cn.xiaoju.ledger.vip.VipMapper.Order;
import cn.xiaoju.ledger.vip.VipMapper.Refund;
import com.wechat.pay.java.service.payments.model.Transaction;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import static cn.xiaoju.ledger.vip.PaymentGateway.WECHAT_PAY;

/** 只接收已通过微信支付验签和解密的交易。先锁买家，再读订单，串行处理查单与重复回调。 */
@Service
@ConditionalOnProperty(prefix = "wechat.merchant", name = "enabled", havingValue = "true")
public class PaymentEvents {
    private final VipMapper mapper;
    private final OrderService orders;
    private final MerchantPayment payment;
    private final MerchantSettings settings;

    public PaymentEvents(VipMapper mapper, OrderService orders, MerchantPayment payment, MerchantSettings settings) {
        this.mapper = mapper;
        this.orders = orders;
        this.payment = payment;
        this.settings = settings;
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public void paid(Transaction trade) {
        require(trade != null && trade.getTradeState() == Transaction.TradeStateEnum.SUCCESS);
        Order order = lock(trade.getOutTradeNo());
        var receipt = payment.receipt(order, trade);
        orders.paid(order, receipt);
    }

    // 微信 SDK 的通用 RefundNotification 缺少直连商户号。保留原始字段名以便验签解密后核对 mchid。
    public record RefundNotice(String mchid, String out_trade_no, String transaction_id, String refund_id,
                               String out_refund_no, String refund_status, Money amount) {}
    public record Money(Integer total, Integer refund, String currency) {}

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public void refunded(String event, RefundNotice notice) {
        require(notice != null && settings.mchId().equals(notice.mchid())
                && event.equals("REFUND." + notice.refund_status()));
        Order order = lock(notice.out_trade_no());
        require(notice.transaction_id() != null && notice.transaction_id().matches("[0-9]{1,32}")
                && (order.tradeNo() == null || order.tradeNo().equals(notice.transaction_id())));
        if (!"SUCCESS".equals(notice.refund_status())) return;
        Money amount = notice.amount();
        require(amount != null && Integer.valueOf(order.amountFen()).equals(amount.total())
                && (amount.currency() == null || "CNY".equals(amount.currency()))
                && amount.refund() != null && amount.refund() > 0 && amount.refund() <= order.amountFen()
                && notice.refund_id() != null && notice.refund_id().matches("[0-9]{1,32}")
                && notice.out_refund_no() != null && notice.out_refund_no().matches("[a-zA-Z0-9_|*@-]{1,64}"));
        orders.recordRefund(order, new Refund(notice.refund_id(), notice.out_refund_no(),
                order.orderNo(), notice.transaction_id(), amount.refund()));
    }

    private Order lock(String number) {
        require(number != null && number.matches("[0-9a-f]{32}"));
        var order = mapper.notifiedOrder(number);
        require(order != null && order.environment() == WECHAT_PAY);
        mapper.lockUser(order.accountId());
        return mapper.order(order.accountId(), number);
    }

    private static void require(boolean valid) {
        if (!valid) throw ApiException.invalid("微信通知与订单不一致");
    }
}
