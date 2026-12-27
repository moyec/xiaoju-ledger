package cn.xiaoju.ledger.auth;

import cn.xiaoju.ledger.api.ApiException;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

import static org.junit.jupiter.api.Assertions.*;

class WeChatGatewayTest {
    private final JsonMapper json = JsonMapper.builder().build();

    @Test
    void exposesOnlyTheWeChatIdentity() {
        var body = json.readTree("""
                {"openid":"account-one","session_key":"discard","unionid":"unused"}
                """);
        assertEquals("account-one", WeChatGateway.parseResponse(body));
    }

    @Test
    void rejectsMissingIdentityAndWeChatErrorsWithoutEchoingSecrets() {
        for (String response : new String[]{"{}", "null", "{\"openid\":\"\"}",
                "{\"errcode\":40029,\"errmsg\":\"sensitive\"}",
                "{\"errcode\":-1,\"openid\":\"ignore\"}"}) {
            var failure = assertThrows(ApiException.class,
                    () -> WeChatGateway.parseResponse(json.readTree(response)));
            assertFalse(failure.getMessage().contains("sensitive"));
        }
    }
}
