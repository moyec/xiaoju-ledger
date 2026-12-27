package cn.xiaoju.ledger;

import com.wechat.pay.java.core.RSAPublicKeyConfig;
import com.wechat.pay.java.core.auth.Validator;
import com.wechat.pay.java.core.http.AbstractHttpClient;
import com.wechat.pay.java.core.http.HttpRequest;
import com.wechat.pay.java.core.http.JsonRequestBody;
import com.wechat.pay.java.core.http.OriginalResponse;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.io.InputStream;
import java.time.OffsetDateTime;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Pattern;

import static org.junit.jupiter.api.Assertions.*;

/** 只替换官方 SDK 的最后一跳网络传输。请求签名、响应验签和对象映射走正式 SDK。 */
final class LocalPayTransport extends AbstractHttpClient {
    private static final String QUERY = "/v3/pay/transactions/out-trade-no/";
    private static final Pattern PARTS = Pattern.compile("([a-z_]+)=\"([^\"]+)\"");
    private final PayKeys keys;
    private final ObjectMapper json;
    private final AtomicLong sequence = new AtomicLong(1);
    private final Map<String, JsonNode> prepayments = new ConcurrentHashMap<>();
    private final Map<String, String> trades = new ConcurrentHashMap<>();
    final Map<String, String> states = new ConcurrentHashMap<>();
    final Map<String, Integer> variation = new ConcurrentHashMap<>();
    final java.util.Set<String> certificateOrders = ConcurrentHashMap.newKeySet();
    final java.util.Set<String> badSignatures = ConcurrentHashMap.newKeySet();
    final java.util.Set<String> payOnClose = ConcurrentHashMap.newKeySet();
    final java.util.Set<String> closed = ConcurrentHashMap.newKeySet();
    volatile Runnable onBuyerCode = () -> {};

    LocalPayTransport(RSAPublicKeyConfig sdk, Validator validator, PayKeys keys, ObjectMapper json) {
        super(sdk.createCredential(), validator);
        this.keys = keys;
        this.json = json;
    }

    JsonNode prepayment(String number) { return prepayments.get(number); }
    String trade(String number) { return trades.get(number); }

    Map<String, Object> transaction(String number, String state) {
        var input = prepayment(number);
        var total = input.path("amount").path("total").intValue() + variation.getOrDefault(number, 0);
        return new HashMap<>(Map.of("appid", PayKeys.APP, "mchid", PayKeys.MCH, "out_trade_no", number,
                "transaction_id", trade(number), "trade_state", state, "trade_type", "JSAPI",
                "amount", Map.of("total", total, "payer_total", total - 1, "currency", "CNY"),
                "payer", Map.of("openid", input.path("payer").path("openid").asString())));
    }

    @Override protected OriginalResponse innerExecute(HttpRequest request) {
        assertEquals("https", request.getUrl().getProtocol());
        assertEquals("api.mch.weixin.qq.com", request.getUrl().getHost());
        assertEquals(PayKeys.PUB_ID, request.getHeaders().getHeader("Wechatpay-Serial"));
        String method = request.getHttpMethod().name();
        String payload = request.getBody() == null ? "" : ((JsonRequestBody) request.getBody()).getBody();
        var auth = request.getHeaders().getHeader("Authorization");
        assertTrue(auth.startsWith("WECHATPAY2-SHA256-RSA2048 "));
        var parts = new HashMap<String, String>();
        var matcher = PARTS.matcher(auth);
        while (matcher.find()) parts.put(matcher.group(1), matcher.group(2));
        assertEquals(PayKeys.MCH, parts.get("mchid"));
        assertEquals(PayKeys.SERIAL, parts.get("serial_no"));
        keys.verifyMerchant(String.join("\n", method, request.getUrl().getFile(), parts.get("timestamp"),
                parts.get("nonce_str"), payload, ""), parts.get("signature"));

        String number;
        String response;
        int status = 200;
        String path = request.getUrl().getPath();
        if ("POST".equals(method) && "/v3/pay/transactions/jsapi".equals(path)) {
            var data = json.readTree(payload);
            assertEquals(PayKeys.MCH, data.path("mchid").asString());
            assertEquals(PayKeys.APP, data.path("appid").asString());
            assertEquals(PayKeys.CALLBACK, data.path("notify_url").asString());
            assertEquals("CNY", data.path("amount").path("currency").asString());
            assertTrue(data.path("amount").path("total").intValue() > 0);
            assertTrue(data.path("description").asString().contains("小橘记一笔"));
            assertFalse(data.has("api_v3_key"));
            assertFalse(data.has("app_secret"));
            OffsetDateTime.parse(data.path("time_expire").asString());
            number = data.path("out_trade_no").asString();
            assertTrue(number.matches("[a-f0-9]{32}"));
            if ("test-only-transition".equals(data.at("/payer/openid").asString())) certificateOrders.add(number);
            var existing = prepayments.putIfAbsent(number, data);
            if (existing != null) assertEquals(existing, data, "同一请求重试的预下单字段必须保持一致");
            trades.computeIfAbsent(number, _ -> "420000000000000" + sequence.incrementAndGet());
            if ("test-only-browser-buyer".equals(data.path("payer").path("openid").asString())) {
                states.put(number, "SUCCESS");
            }
            response = json.writeValueAsString(Map.of("prepay_id", "wx" + number));
        } else if ("POST".equals(method) && path.startsWith(QUERY) && path.endsWith("/close")) {
            number = path.substring(QUERY.length(), path.length() - "/close".length());
            assertEquals(PayKeys.MCH, json.readTree(payload).path("mchid").asString());
            assertEquals("NOTPAY", states.getOrDefault(number, "NOTPAY"));
            if (payOnClose.remove(number)) {
                states.put(number, "SUCCESS");
                status = 400;
                response = json.writeValueAsString(Map.of("code", "ORDERPAID", "message", "订单已支付"));
            } else {
                closed.add(number);
                states.put(number, "CLOSED");
                status = 204;
                response = "";
            }
        } else if ("GET".equals(method) && path.startsWith(QUERY)) {
            number = path.substring(QUERY.length());
            assertEquals("mchid=" + PayKeys.MCH, request.getUrl().getQuery());
            response = json.writeValueAsString(transaction(number, states.getOrDefault(number, "NOTPAY")));
        } else {
            throw new AssertionError("禁止任何其他微信网络调用");
        }
        String signed = badSignatures.contains(number) ? response + " " : response;
        var headers = certificateOrders.contains(number) ? keys.certificateHeaders(signed) : keys.signedHeaders(signed, 0);
        return new OriginalResponse.Builder().request(request).contentType("application/json")
                .statusCode(status).body(response).headers(headers).build();
    }

    @Override protected InputStream innerDownload(HttpRequest request) { throw new AssertionError("禁止下载"); }
    @Override protected String getHttpClientInfo() { return "LocalTransport"; }
}
