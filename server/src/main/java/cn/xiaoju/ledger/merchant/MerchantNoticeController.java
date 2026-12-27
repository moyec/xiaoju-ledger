package cn.xiaoju.ledger.merchant;

import cn.xiaoju.ledger.api.ApiException;
import cn.xiaoju.ledger.vip.PaymentEvents;
import com.wechat.pay.java.core.notification.NotificationParser;
import com.wechat.pay.java.core.notification.RequestParam;
import com.wechat.pay.java.service.payments.model.Transaction;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.time.Clock;

/** 微信支付回调不携带小程序会话。使用原始字节验签，验证通过且事务提交后才返回 204。 */
@RestController
@ConditionalOnProperty(prefix = "wechat.merchant", name = "enabled", havingValue = "true")
public class MerchantNoticeController {
    private static final int LIMIT = 64 * 1024;
    private static final String RSA = "WECHATPAY2-SHA256-RSA2048";
    private final MerchantSettings settings;
    private final NotificationParser parser;
    private final ObjectMapper json;
    private final Clock clock;
    private final PaymentEvents events;

    public MerchantNoticeController(MerchantSettings settings, NotificationParser parser,
                                    ObjectMapper json, Clock clock, PaymentEvents events) {
        this.settings = settings;
        this.parser = parser;
        this.json = json;
        this.clock = clock;
        this.events = events;
    }

    @PostMapping(value = MerchantSettings.NOTIFY_PATH, consumes = MediaType.APPLICATION_JSON_VALUE)
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void accept(HttpServletRequest request) throws IOException {
        var params = signedBody(request);
        // 外层字段仅用于选择解密类型。业务层只接收 SDK 校验签名并解密后的交易数据。
        JsonNode body;
        try {
            body = json.readTree(params.getBody());
        } catch (JacksonException invalidJson) {
            throw invalid();
        }
        if (body == null || !"encrypt-resource".equals(body.path("resource_type").asString(""))) throw invalid();
        var resource = body.path("resource");
        if (!"AEAD_AES_256_GCM".equals(resource.path("algorithm").asString(""))) throw invalid();
        String type = resource.path("original_type").asString("");
        String event = body.path("event_type").asString("");
        switch (event) {
            case "TRANSACTION.SUCCESS" -> {
                if (!"transaction".equals(type)) throw invalid();
                events.paid(parse(params, Transaction.class));
            }
            case "REFUND.SUCCESS", "REFUND.CLOSED", "REFUND.ABNORMAL" -> {
                if (!"refund".equals(type)) throw invalid();
                events.refunded(event, parse(params, PaymentEvents.RefundNotice.class));
            }
            default -> throw invalid();
        }
    }

    private RequestParam signedBody(HttpServletRequest request) throws IOException {
        String serial = header(request, "Wechatpay-Serial");
        String timestamp = header(request, "Wechatpay-Timestamp");
        String nonce = header(request, "Wechatpay-Nonce");
        String signature = header(request, "Wechatpay-Signature");
        String type = request.getHeader("Wechatpay-Signature-Type");
        // 这里仅限制标识格式。签名始终由 SDK 按准确公钥 ID 或受信平台证书序列号验证。
        boolean knownForm = settings.publicKeyId().equals(serial)
                || (settings.certificateTransition() && PlatformCertificates.isSerial(serial));
        if (!knownForm || (type != null && !RSA.equals(header(request, "Wechatpay-Signature-Type")))
                || !timestamp.matches("[0-9]{10}") || Math.abs(clock.instant().getEpochSecond() - Long.parseLong(timestamp)) > 300
                || nonce.length() > 64 || signature.length() > 512 || request.getContentLengthLong() > LIMIT) {
            throw invalid();
        }
        byte[] raw = request.getInputStream().readNBytes(LIMIT + 1);
        if (raw.length == 0 || raw.length > LIMIT) throw invalid();
        try {
            String body = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(raw)).toString();
            return new RequestParam.Builder().serialNumber(serial).timestamp(timestamp).nonce(nonce)
                    .signature(signature).signType(RSA).body(body).build();
        } catch (CharacterCodingException invalidUtf8) {
            throw invalid();
        }
    }

    private static String header(HttpServletRequest request, String name) {
        var values = request.getHeaders(name);
        if (!values.hasMoreElements()) throw invalid();
        String value = values.nextElement();
        if (value.isBlank() || values.hasMoreElements()) throw invalid();
        return value;
    }

    private <T> T parse(RequestParam params, Class<T> type) {
        try {
            return parser.parse(params, type);
        } catch (RuntimeException invalidNotice) {
            // 不输出签名原文、通知密文、明文或 SDK 异常。
            throw invalid();
        }
    }

    private static ApiException invalid() {
        return new ApiException(HttpStatus.UNAUTHORIZED, "INVALID_NOTICE", "微信支付通知验证失败");
    }
}
