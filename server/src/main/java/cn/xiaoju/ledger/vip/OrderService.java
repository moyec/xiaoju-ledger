package cn.xiaoju.ledger.vip;

import cn.xiaoju.ledger.api.ApiException;
import cn.xiaoju.ledger.merchant.MembershipDelivery;
import cn.xiaoju.ledger.vip.VipMapper.Order;
import cn.xiaoju.ledger.vip.VipMapper.Plan;
import cn.xiaoju.ledger.vip.VipMapper.Refund;
import org.springframework.http.HttpStatus;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.*;

import static cn.xiaoju.ledger.vip.PaymentGateway.WECHAT_PAY;
import static cn.xiaoju.ledger.vip.PaymentGateway.PAYMENT_WINDOW_MINUTES;

/** 微信网络请求都在事务之外。套餐快照、订单状态和权益均由服务端决定。 */
@Service
public class OrderService {
    private static final Logger LOG = LoggerFactory.getLogger(OrderService.class);
    private final VipMapper mapper;
    private final Membership membership;
    private final PaymentGateway platform;
    private final TransactionTemplate tx;
    private final MembershipDelivery delivery;

    public OrderService(VipMapper mapper, Membership membership, Optional<PaymentGateway> platform,
                        Optional<MembershipDelivery> delivery, TransactionTemplate tx) {
        this.mapper = mapper;
        this.membership = membership;
        this.platform = platform.orElse(null);
        this.delivery = delivery.orElse(null);
        this.tx = tx;
    }

    public record Offer(String code, String title, int months, int priceFen, boolean recommended, String quote) {}
    public record Catalog(String paymentMethod, boolean paymentAvailable, boolean verificationAvailable,
                          boolean iosAvailable, int trialDays, List<Offer> plans) {}
    public record Purchase(String planCode, String quote, String requestId, String code) {}
    public record Item(String orderNo, String title, int months, int amountFen, long createdAt, String state, boolean verifiable) {}
    public record Checkout(Item order, PaymentGateway.Parameters payment) {}

    /** 匿名展示套餐，仅返回可展示的商品字段。每次请求直接查询上架的套餐。 */
    public Catalog plans() {
        return new Catalog("WECHAT_PAY", platform != null && platform.accepting(), platform != null,
                platform != null && platform.iosAvailable(),
                mapper.trialDays(), mapper.plans().stream().map(OrderService::offer).toList());
    }

    public List<Item> orders(String id) {
        return mapper.orders(id).stream().map(OrderService::item).toList();
    }

    public Checkout create(String account, Purchase input) {
        if (platform == null || !platform.accepting()) throw disabled();
        if (input == null || input.planCode() == null || input.planCode().length() > 32 || input.quote() == null
                || input.requestId() == null || !input.requestId().matches("[a-zA-Z0-9_-]{8,64}")
                || input.code() == null || input.code().isBlank() || input.code().length() > 256) {
            throw ApiException.invalid("请重新选择套餐");
        }
        String openId = platform.verify(account, input.code());
        Order order = tx.execute(status -> {
            mapper.lockUser(account);
            var previous = mapper.findRequest(account, input.requestId());
            if (previous != null) {
                if (!previous.planCode().equals(input.planCode()) || !input.quote().equals(quote(previous.planCode(),
                        previous.title(), previous.months(), previous.amountFen(), previous.productId()))
                        || previous.environment() != WECHAT_PAY) throw changed();
                if (!"PENDING".equals(previous.state())) return previous;
                if (expired(previous)) {
                    throw ApiException.invalid("支付请求已过期，请重新下单");
                }
            }
            var current=mapper.member(account);
            if (current!=null && current.paused()) throw ApiException.invalid("会员权益已暂停，请先联系小橘客服");
            // 与运营调价互斥，写入的是数据库中当前的价格、商品和时长。
            Plan plan = mapper.plan(input.planCode());
            if (plan == null || !offer(plan).quote().equals(input.quote())) throw changed();
            if (previous != null) return previous;
            String number = UUID.randomUUID().toString().replace("-", "");
            mapper.insertOrder(number, account, input.requestId(), plan, WECHAT_PAY, membership.now());
            return mapper.order(account, number);
        });
        return new Checkout(item(order), "PENDING".equals(order.state()) ? platform.prepay(order, openId) : null);
    }

    public Item confirm(String account, String number) {
        requireEnabled();
        var order = mapper.order(account, number);
        if (order == null) throw new ApiException(HttpStatus.NOT_FOUND, "NO_ORDER", "未找到订单");
        return check(order, false);
    }

    private Item check(Order order, boolean background) {
        if (closed(order)) return item(order);
        String number = order.orderNo();
        if (order.environment() != WECHAT_PAY) throw mismatch();
        var receipt = platform.query(order, expired(order));
        if (receipt == null || !number.equals(receipt.orderNo())) throw mismatch();
        Order updated = tx.execute(status -> apply(order.accountId(), number, receipt, background));
        // 发货上报只在已领取的定时任务执行。网络失败不会回滚已经发放的会员，下一轮继续。
        if (background && delivery != null && !updated.delivered() && "PAID".equals(updated.state())
                && receipt.result() == PaymentGateway.Result.PAID) {
            delivery.upload(updated, receipt);
            mapper.reported(number);
        }
        return item(updated);
    }

    /** 已验签的微信交易和主动查单共用同一把用户锁，通知不能直接更改会员。 */
    void paid(Order order, PaymentGateway.Receipt receipt) {
        requireEnabled();
        if (order.environment() != WECHAT_PAY || !order.orderNo().equals(receipt.orderNo())
                || receipt.result() != PaymentGateway.Result.PAID) throw mismatch();
        apply(order.accountId(), order.orderNo(), receipt, false);
    }

    /** 调用方已验签并在事务中锁定买家。先记成功退款，原支付单查到已退且金额对齐后再撤销权益。 */
    void recordRefund(Order order, Refund row) {
        requireEnabled();
        if (order.environment() != WECHAT_PAY || !order.orderNo().equals(row.orderNo())) throw mismatch();
        String trade = row.tradeNo();
        requireRefund(trade.length() <= 64 && (order.tradeNo() == null || order.tradeNo().equals(trade))
                && row.wxRefundId().length() <= 64 && row.merchantRefundId().length() <= 64 && row.refundFen() > 0);
        var same = mapper.refunds(row);
        if (!same.isEmpty()) {
            requireRefund(same.size() == 1 && row.equals(same.getFirst()));
            return;
        }
        requireRefund(mapper.refundedFen(row.orderNo(), trade) + row.refundFen() <= order.amountFen());
        mapper.addRefund(row);
        mapper.requestCheck(order.orderNo());
    }

    private static void requireRefund(boolean valid) {
        if (!valid) throw ApiException.invalid("退款通知与订单不一致");
    }

    private Order apply(String account, String number, PaymentGateway.Receipt receipt, boolean background) {
        mapper.lockUser(account);
        var order = mapper.order(account, number);
        if (closed(order)) return order;
        boolean pending = "PENDING".equals(order.state());
        switch (receipt.result()) {
            case PAID, REFUNDED -> {
                if (receipt.tradeNo() == null || receipt.tradeNo().isBlank() || receipt.tradeNo().length() > 64
                        || receipt.totalFen() != order.amountFen()
                        || order.tradeNo() != null && !order.tradeNo().equals(receipt.tradeNo())) throw mismatch();
                if (receipt.result() == PaymentGateway.Result.REFUNDED) {
                    // 原支付单查到 REFUND，还必须核对已验签的成功退款总额。
                    // 单次部分退款、退款失败、回调缺失或跨单错配都不自动收回用户权益。
                    if (mapper.refundedFen(number, receipt.tradeNo()) != order.amountFen()) {
                        mapper.checked(number);
                        return mapper.order(account, number);
                    }
                    mapper.transition(number, "REFUNDED", receipt.tradeNo());
                    if (!pending) membership.reverse(order);
                } else {
                    // 全额退款通知可能先于支付通知到达。不能让延迟的支付结果再次发放权益。
                    if (pending && mapper.refundedFen(number, receipt.tradeNo()) == order.amountFen()) {
                        mapper.requestCheck(number);
                        return order;
                    }
                    if (pending) {
                        mapper.transition(number, "PAID", receipt.tradeNo());
                        membership.grant(order);
                        if (delivery == null) mapper.delivered(number);
                        else if (!background) mapper.requestCheck(number);
                    } else if (order.delivered()) {
                        mapper.checked(number);
                    }
                }
            }
            case CLOSED -> {
                if (pending) mapper.transition(number, "CLOSED", null);
                else mapper.checked(number);
            }
            case PENDING -> mapper.checked(number);
        }
        return mapper.order(account, number);
    }

    @Scheduled(fixedDelay = 300000, initialDelay = 60000)
    public void reconcile() {
        if (platform == null) return;
        for (Order row : mapper.pending(WECHAT_PAY)) {
            try {
                if (mapper.claim(WECHAT_PAY, row.orderNo()) == 1) check(row, true);
            } catch (RuntimeException retryLater) {
                LOG.warn("会员核账或上报失败，稍后重试。订单末 6 位 {}，错误类型 {}",
                        row.orderNo().substring(row.orderNo().length() - 6), retryLater.getClass().getSimpleName());
                mapper.checked(row.orderNo());
            }
        }
    }

    private boolean expired(Order order) {
        return "PENDING".equals(order.state()) && !order.createdAt().plusMinutes(PAYMENT_WINDOW_MINUTES).isAfter(membership.now());
    }

    private static boolean closed(Order order) {
        return "REFUNDED".equals(order.state()) || "CLOSED".equals(order.state());
    }

    private static Item item(Order order) {
        return new Item(order.orderNo(), order.title(), order.months(), order.amountFen(),
                Membership.millis(order.createdAt()), order.state(), order.environment() == WECHAT_PAY);
    }

    private static Offer offer(Plan p) {
        return new Offer(p.code(), p.title(), p.months(), p.priceFen(), p.recommended(),
                quote(p.code(), p.title(), p.months(), p.priceFen(), p.productId()));
    }

    // 报价摘要只用来检测页面内容过期，不承担鉴权。下单接口不接收客户端金额。
    private static String quote(String code, String title, int months, int fen, String productId) {
        String row = String.join("\n", "WECHAT_PAY", code, title, String.valueOf(months), String.valueOf(fen), productId);
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(row.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private void requireEnabled() {
        if (platform == null) throw disabled();
    }

    private static ApiException disabled() {
        return new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "PAYMENT_DISABLED", "会员购买暂未开放");
    }

    private static ApiException mismatch() {
        return new ApiException(HttpStatus.BAD_GATEWAY, "ORDER_MISMATCH", "微信订单尚未核对成功，请稍后刷新");
    }

    private static ApiException changed() {
        return new ApiException(HttpStatus.CONFLICT, "PRICE_CHANGED", "套餐已调整，请核对最新价格后重新确认");
    }
}
