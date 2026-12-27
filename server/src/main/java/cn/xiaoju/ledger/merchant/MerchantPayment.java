package cn.xiaoju.ledger.merchant;

import cn.xiaoju.ledger.api.ApiException;
import cn.xiaoju.ledger.auth.SessionService;
import cn.xiaoju.ledger.auth.WeChatClient;
import cn.xiaoju.ledger.vip.PaymentGateway;
import cn.xiaoju.ledger.vip.VipMapper.Order;
import com.wechat.pay.java.core.exception.WechatPayException;
import com.wechat.pay.java.core.exception.ServiceException;
import com.wechat.pay.java.service.payments.jsapi.model.CloseOrderRequest;
import com.wechat.pay.java.service.payments.jsapi.JsapiServiceExtension;
import com.wechat.pay.java.service.payments.jsapi.model.Amount;
import com.wechat.pay.java.service.payments.jsapi.model.Payer;
import com.wechat.pay.java.service.payments.jsapi.model.PrepayRequest;
import com.wechat.pay.java.service.payments.jsapi.model.QueryOrderByOutTradeNoRequest;
import com.wechat.pay.java.service.payments.model.Transaction;
import org.springframework.http.HttpStatus;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;

/** 小程序直连商户支付。微信预下单与查单均在数据库事务之外执行。 */
public final class MerchantPayment implements PaymentGateway {
    private static final Logger LOG = LoggerFactory.getLogger(MerchantPayment.class);
    private final String appId;
    private final MerchantSettings settings;
    private final JsapiServiceExtension service;
    private final WeChatClient login;
    private final SessionService sessions;

    public MerchantPayment(String appId, MerchantSettings settings, JsapiServiceExtension service,
                           WeChatClient login, SessionService sessions) {
        this.appId = appId;
        this.settings = settings;
        this.service = service;
        this.login = login;
        this.sessions = sessions;
    }

    @Override public boolean accepting() { return settings.enabled() && settings.acceptOrders(); }
    @Override public boolean iosAvailable() { return accepting() && settings.iosEnabled(); }

    @Override
    public String verify(String account, String code) {
        String openId = login.resolveOpenId(code);
        sessions.checkIdentity(account, openId);
        return openId;
    }

    @Override
    public Parameters prepay(Order order, String openId) {
        require(order.environment() == WECHAT_PAY && "PENDING".equals(order.state()) && order.amountFen() > 0);
        var input = new PrepayRequest();
        input.setAppid(appId);
        input.setMchid(settings.mchId());
        input.setDescription("小橘记一笔-" + order.title() + "会员");
        input.setOutTradeNo(order.orderNo());
        input.setNotifyUrl(settings.notifyUrl());
        // 重试使用原始订单的到期时间，不能因重复点击延长可付款期限。
        input.setTimeExpire(order.createdAt().plusMinutes(PAYMENT_WINDOW_MINUTES).withNano(0)
                .atOffset(ZoneOffset.UTC).withOffsetSameInstant(ZoneOffset.ofHours(8))
                .format(DateTimeFormatter.ISO_OFFSET_DATE_TIME));
        var amount = new Amount();
        amount.setCurrency("CNY");
        amount.setTotal(order.amountFen());
        input.setAmount(amount);
        var payer = new Payer();
        payer.setOpenid(openId);
        input.setPayer(payer);
        try {
            var result = service.prepayWithRequestPayment(input);
            require(appId.equals(result.getAppId()) && "RSA".equals(result.getSignType())
                    && result.getPackageVal() != null && result.getPackageVal().matches("prepay_id=[a-zA-Z0-9_-]{1,64}")
                    && !"prepay_id=null".equals(result.getPackageVal()));
            return new Parameters(result.getTimeStamp(), result.getNonceStr(), result.getPackageVal(),
                    result.getSignType(), result.getPaySign());
        } catch (WechatPayException error) {
            // 微信 SDK 的完整异常可能包含签名或身份。仅返回可展示的错误信息。
            throw unavailable("预下单", error);
        }
    }

    @Override
    public Receipt query(Order order, boolean expired) {
        require(order.environment() == WECHAT_PAY);
        var input = new QueryOrderByOutTradeNoRequest();
        input.setMchid(settings.mchId());
        input.setOutTradeNo(order.orderNo());
        try {
            var trade = service.queryOrderByOutTradeNo(input);
            var checked = receipt(order, trade);
            // 仅微信明确返回未支付才关单。USERPAYING、未知状态和网络超时保留原单。
            if (expired && "PENDING".equals(order.state()) && trade.getTradeState() == Transaction.TradeStateEnum.NOTPAY) {
                var close = new CloseOrderRequest();
                close.setMchid(settings.mchId());
                close.setOutTradeNo(order.orderNo());
                try {
                    service.closeOrder(close);
                    return new Receipt(order.orderNo(), null, order.amountFen(), Result.CLOSED, null);
                } catch (ServiceException race) {
                    // 关单瞬间可能已付款，业务错误码不能代替验签后的微信交易。
                    if ("ORDERPAID".equals(race.getErrorCode()) || "ORDERCLOSED".equals(race.getErrorCode())) {
                        return receipt(order, service.queryOrderByOutTradeNo(input));
                    }
                    throw race;
                }
            }
            return checked;
        } catch (WechatPayException error) {
            throw unavailable("查单或关单", error);
        }
    }

    /** 主动查单和已验签的支付通知使用完全相同的交易校验。 */
    public Receipt receipt(Order order, Transaction trade) {
        require(order.environment() == WECHAT_PAY && trade != null
                && appId.equals(trade.getAppid()) && settings.mchId().equals(trade.getMchid())
                && order.orderNo().equals(trade.getOutTradeNo()) && trade.getTradeState() != null);
        Result result = switch (trade.getTradeState()) {
            case SUCCESS -> Result.PAID;
            case REFUND -> Result.REFUNDED;
            case NOTPAY, USERPAYING, ACCEPT -> Result.PENDING;
            case CLOSED, REVOKED, PAYERROR -> Result.CLOSED;
        };
        if (result == Result.PAID || result == Result.REFUNDED) {
            // 优惠券可使 payer_total 小于 total，必须核对商户订单总价。
            require(trade.getTradeType() == Transaction.TradeTypeEnum.JSAPI
                    && trade.getAmount() != null && "CNY".equals(trade.getAmount().getCurrency())
                    && Integer.valueOf(order.amountFen()).equals(trade.getAmount().getTotal())
                    && trade.getPayer() != null && trade.getPayer().getOpenid() != null
                    && !trade.getPayer().getOpenid().isBlank()
                    && trade.getTransactionId() != null && trade.getTransactionId().matches("[0-9]{1,32}")
                    && (order.tradeNo() == null || order.tradeNo().equals(trade.getTransactionId())));
            sessions.checkIdentity(order.accountId(), trade.getPayer().getOpenid());
        }
        return new Receipt(order.orderNo(), trade.getTransactionId(), order.amountFen(), result,
                result == Result.PAID ? trade.getPayer().getOpenid() : null);
    }

    private static void require(boolean valid) {
        if (!valid) throw new ApiException(HttpStatus.BAD_GATEWAY, "ORDER_MISMATCH", "微信交易与订单不一致");
    }

    private static ApiException unavailable(String operation, WechatPayException error) {
        // 白名单格式保留可定位的微信错误码，避免输出整条 ServiceException 和请求内容。
        String reason = error.getClass().getSimpleName();
        if (error instanceof ServiceException service && service.getErrorCode() != null
                && service.getErrorCode().matches("[A-Z][A-Z0-9_]{1,45}")) {
            reason = service.getErrorCode();
        }
        LOG.warn("微信支付{}失败，错误类型 {}", operation, reason);
        return new ApiException(HttpStatus.BAD_GATEWAY, "PAYMENT_UNAVAILABLE", "微信支付暂时无法确认，请在订单记录中核对");
    }
}
