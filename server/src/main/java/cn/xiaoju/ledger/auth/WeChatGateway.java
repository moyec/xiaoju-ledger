package cn.xiaoju.ledger.auth;

import cn.xiaoju.ledger.api.ApiException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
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

@Component
public final class WeChatGateway implements WeChatClient {
    private static final String ENDPOINT = "https://api.weixin.qq.com/sns/jscode2session";
    private final HttpClient http = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(3)).build();
    private final String appId;
    private final String secret;
    private final ObjectMapper json;

    public WeChatGateway(@Value("${wechat.app-id}") String appId,
                         @Value("${wechat.app-secret}") String secret,
                         ObjectMapper json) {
        if (appId.isBlank() || secret.isBlank()) {
            throw new IllegalStateException("请配置微信 AppID 和 WX_APP_SECRET");
        }
        this.appId = appId;
        this.secret = secret;
        this.json = json;
    }

    @Override
    public String resolveOpenId(String code) {
        return exchange(code).openId();
    }

    @Override
    public Identity exchange(String code) {
        var uri = UriComponentsBuilder.fromUriString(ENDPOINT)
                .queryParam("appid", "{id}").queryParam("secret", "{secret}")
                .queryParam("js_code", "{code}").queryParam("grant_type", "authorization_code")
                .encode().buildAndExpand(appId, secret, code).toUri();
        var request = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(6)).GET().build();
        try {
            var response = http.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() != 200) throw unavailable();
            var body = json.readTree(response.body());
            return new Identity(parseResponse(body), body.path("session_key").asString(""));
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw unavailable();
        } catch (IOException | JacksonException failure) {
            // 不记录包含 AppSecret 的请求 URL，也不回传微信原始响应。
            throw unavailable();
        }
    }

    static String parseResponse(JsonNode body) {
        if (body == null || !body.isObject()) throw unavailable();
        int error = body.path("errcode").asInt(0);
        if (error == 40029 || error == 40163) {
            throw ApiException.invalid("微信登录凭证已失效，请重新登录");
        }
        if (error != 0 || !body.path("openid").isString()) throw unavailable();
        String openId = body.get("openid").asString();
        if (openId.isBlank() || openId.length() > 128) throw unavailable();
        return openId;
    }

    private static ApiException unavailable() {
        return new ApiException(HttpStatus.BAD_GATEWAY, "WECHAT_UNAVAILABLE", "微信登录服务暂时不可用");
    }
}
