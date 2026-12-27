package cn.xiaoju.ledger.merchant;

import cn.xiaoju.ledger.vip.PaymentGateway;
import cn.xiaoju.ledger.vip.VipMapper.Order;
import cn.xiaoju.ledger.wechat.WeChatApi;

import java.time.Clock;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Map;

/** 开通微信订单发货管理后，会员生效才上报。付款人来自本次已验签查单，不另外存储。 */
public final class MembershipDelivery {
    private static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("uuuu-MM-dd'T'HH:mm:ss.SSSXXX")
            .withZone(ZoneOffset.ofHours(8));
    private final WeChatApi api;
    private final Clock clock;

    public MembershipDelivery(WeChatApi api, Clock clock) {
        this.api = api;
        this.clock = clock;
    }

    public void upload(Order order, PaymentGateway.Receipt receipt) {
        if (!"PAID".equals(order.state()) || order.delivered() || receipt.result() != PaymentGateway.Result.PAID
                || !order.orderNo().equals(receipt.orderNo()) || !order.tradeNo().equals(receipt.tradeNo())
                || receipt.payerId() == null || receipt.payerId().isBlank()) {
            throw new IllegalStateException("仅已核对且已生效的会员订单可上报");
        }
        api.send("/wxa/sec/order/upload_shipping_info", Map.of(
                "order_key", Map.of("order_number_type", 2, "transaction_id", receipt.tradeNo()),
                "delivery_mode", 1, "logistics_type", 3,
                "shipping_list", List.of(Map.of("item_desc", "小橘记一笔 " + order.title() + "会员")),
                "upload_time", TIME.format(clock.instant()),
                "payer", Map.of("openid", receipt.payerId())));
    }
}
