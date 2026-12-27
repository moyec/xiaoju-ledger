package cn.xiaoju.ledger.wechat;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.util.UriComponentsBuilder;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Map;

import static cn.xiaoju.ledger.wechat.WeChatContact.unavailable;

@Component
public class WeChatApi {
    private final String appId;
    private final String secret;
    private final ObjectMapper json;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();
    private String token;
    private long expires;

    public WeChatApi(@Value("${wechat.app-id}") String appId, @Value("${wechat.app-secret}") String secret,
                     ObjectMapper json) {
        this.appId = appId;
        this.secret = secret;
        this.json = json;
    }

    private synchronized String token() {
        long now = System.currentTimeMillis();
        if (token != null && expires > now) return token;
        var body = json.writeValueAsString(Map.of("grant_type", "client_credential", "appid", appId, "secret", secret));
        var response = post("/cgi-bin/stable_token", body, null);
        String value = response.path("access_token").asString("");
        if (value.isEmpty()) throw unavailable();
        token = value;
        expires = now + Math.max(0, response.path("expires_in").asInt(0) - 300) * 1000L;
        return token;
    }

    public JsonNode send(String path, Object payload) {
        String body = json.writeValueAsString(payload);
        String current = token();
        var response = post(path, body, current);
        int code = response.path("errcode").asInt(-1);
        if (code == 40001 || code == 42001) {
            synchronized (this) {
                if (current.equals(token)) token = null;
            }
            response = post(path, body, token());
        }
        if (response.path("errcode").asInt(-1) != 0) throw unavailable();
        return response;
    }

    private JsonNode post(String path, String body, String access) {
        var url = UriComponentsBuilder.fromUriString("https://api.weixin.qq.com").path(path);
        if (access != null) url.queryParam("access_token", access);
        var request = HttpRequest.newBuilder(url.build().encode().toUri()).timeout(Duration.ofSeconds(6))
                .header("Content-Type", "application/json").POST(HttpRequest.BodyPublishers.ofString(body)).build();
        try {
            var response = http.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() != 200) throw unavailable();
            var node = json.readTree(response.body());
            if (node == null || !node.isObject()) throw unavailable();
            return node;
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw unavailable();
        } catch (IOException | JacksonException failure) {
            // 不泄漏请求地址、令牌、签名或微信原始响应。
            throw unavailable();
        }
    }
}
