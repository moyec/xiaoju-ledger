package cn.xiaoju.ledger.auth;

import cn.xiaoju.ledger.api.ApiException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/auth")
public class AuthController {
    private final WeChatClient wechat;
    private final SessionService sessions;

    public AuthController(WeChatClient wechat, SessionService sessions) {
        this.wechat = wechat;
        this.sessions = sessions;
    }

    public record Credentials(String code) {}

    @PostMapping("/wechat")
    SessionService.Login login(@RequestBody Credentials credentials) {
        String code = credentials.code();
        if (code == null || code.isBlank() || code.length() > 256) {
            throw ApiException.invalid("请提供有效的微信登录凭证");
        }
        // 微信网络调用在数据库事务外完成，避免等待第三方响应时占用连接。
        return sessions.create(wechat.resolveOpenId(code));
    }

    @DeleteMapping("/session")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void logout(@RequestHeader(HttpHeaders.AUTHORIZATION) String authorization) {
        sessions.revoke(authorization);
    }
}
