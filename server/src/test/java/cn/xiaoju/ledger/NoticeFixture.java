package cn.xiaoju.ledger;

import cn.xiaoju.ledger.merchant.MerchantSettings;
import tools.jackson.databind.ObjectMapper;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.security.SecureRandom;
import java.time.Duration;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;

import static org.junit.jupiter.api.Assertions.*;

/** 生成 APIv3 格式的真实签名与密文，通知只发往本机临时 Spring 端口。 */
final class NoticeFixture {
    private final int port;
    private final PayKeys keys;
    private final ObjectMapper json;
    private final HttpClient http;
    private final LocalPayTransport platform;
    private static final AtomicLong sequence = new AtomicLong(5000000000L);

    NoticeFixture(int port, PayKeys keys, ObjectMapper json, HttpClient http, LocalPayTransport platform) {
        this.port = port;
        this.keys = keys;
        this.json = json;
        this.http = http;
        this.platform = platform;
    }

    Map<String, Object> refund(String number, int refund) {
        long id = sequence.incrementAndGet();
        int total = platform.prepayment(number).path("amount").path("total").intValue();
        return new HashMap<>(Map.of("mchid", PayKeys.MCH, "refund_status", "SUCCESS",
                "out_trade_no", number, "transaction_id", platform.trade(number),
                "refund_id", Long.toString(id), "out_refund_no", "r@_" + id,
                "amount", Map.of("total", total, "refund", refund)));
    }

    String envelope(String event, Map<String, Object> detail) {
        String type = event.startsWith("REFUND.") ? "refund" : "transaction";
        byte[] random = new byte[6];
        new SecureRandom().nextBytes(random);
        String nonce = HexFormat.of().formatHex(random);
        String aad = "refund".equals(type) ? "" : type;
        String cipher = keys.encrypt(aad, nonce, json.writeValueAsString(detail));
        return json.writeValueAsString(Map.of("id", UUID.randomUUID().toString(), "event_type", event,
                "resource_type", "encrypt-resource", "summary", "本地验证",
                "resource", Map.of("original_type", type, "algorithm", "AEAD_AES_256_GCM", "ciphertext", cipher,
                        "nonce", nonce, "associated_data", aad)));
    }

    void send(String event, Map<String, Object> detail, int expected) {
        String body = envelope(event, detail);
        sendRaw(body, keys.signedHeaders(body, 0), expected);
    }

    void sendRaw(String body, Map<String, String> headers, int expected) {
        try {
            var req = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + MerchantSettings.NOTIFY_PATH))
                    .header("Content-Type", "application/json").timeout(Duration.ofSeconds(8))
                    .POST(HttpRequest.BodyPublishers.ofString(body));
            headers.forEach(req::header);
            var response = http.send(req.build(), HttpResponse.BodyHandlers.ofString());
            assertEquals(expected, response.statusCode(), response.body());
            if (expected == 204) assertEquals("", response.body());
            else assertFalse(response.body().contains("ciphertext"));
        } catch (Exception failure) {
            throw new AssertionError(failure);
        }
    }
}
