package cn.xiaoju.ledger;

import com.wechat.pay.java.core.http.HttpClient;
import com.wechat.pay.java.core.http.HttpRequest;
import com.wechat.pay.java.core.http.HttpResponse;
import com.wechat.pay.java.core.http.OriginalResponse;
import tools.jackson.databind.ObjectMapper;

import java.io.InputStream;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.assertEquals;

/** 离线替代微信平台证书接口。响应经 APIv3 加密，解析、解密和缓存均走正式 SDK。 */
final class LocalCertificateTransport implements HttpClient {
    private final PayKeys keys;
    private final String response;
    final AtomicInteger downloads = new AtomicInteger();

    LocalCertificateTransport(PayKeys keys, String response) {
        this.keys = keys;
        this.response = response;
    }

    LocalCertificateTransport(PayKeys keys, ObjectMapper json) {
        this.keys = keys;
        String nonce = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        String cipher = keys.encrypt("certificate", nonce, keys.platformCertificate());
        var encrypted = Map.of("algorithm", "AEAD_AES_256_GCM", "associated_data", "certificate",
                "nonce", nonce, "ciphertext", cipher);
        var cert = Map.of("serial_no", PayKeys.CERT_SERIAL, "effective_time", Instant.now().toString(),
                "expire_time", Instant.now().plusSeconds(86400).toString(), "encrypt_certificate", encrypted);
        response = json.writeValueAsString(Map.of("data", List.of(cert)));
    }

    @Override public <T> HttpResponse<T> execute(HttpRequest request, Class<T> type) {
        assertEquals("GET", request.getHttpMethod().name());
        assertEquals("https://api.mch.weixin.qq.com/v3/certificates?algorithm_type=RSA", request.getUrl().toString());
        downloads.incrementAndGet();
        var original = new OriginalResponse.Builder().request(request).statusCode(200)
                .contentType("application/json").body(response).headers(keys.certificateHeaders(response)).build();
        return new HttpResponse.Builder<T>().originalResponse(original).serviceResponseType(type).build();
    }

    @Override public InputStream download(String url) { throw new AssertionError("禁止下载"); }
}
