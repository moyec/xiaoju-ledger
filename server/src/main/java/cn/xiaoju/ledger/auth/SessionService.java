package cn.xiaoju.ledger.auth;

import cn.xiaoju.ledger.api.ApiException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.HexFormat;
import java.util.UUID;
import java.util.regex.Pattern;

@Service
public class SessionService {
    private static final Pattern BEARER = Pattern.compile("Bearer [A-Za-z0-9_-]{43}");
    private final SecureRandom random = new SecureRandom();
    private final AuthMapper mapper;
    private final String appId;

    public SessionService(AuthMapper mapper, @Value("${wechat.app-id}") String appId) {
        this.mapper = mapper;
        this.appId = appId;
    }

    public record Login(String accountId, String token) {}

    @Transactional
    public Login create(String openId) {
        String identity = digest(appId + ":" + openId);
        mapper.ensureAccount(UUID.randomUUID().toString(), identity);
        String accountId = mapper.findAccount(identity);
        mapper.ensureMainBook(accountId);

        // 只把随机令牌交给本次登录的客户端，数据库保留其摘要。
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        mapper.removeExpired();
        mapper.createSession(digest(token), accountId);
        return new Login(accountId, token);
    }

    /** 支付、订阅时再次换码，必须与发起请求的登录账户一致。 */
    public void checkIdentity(String account, String openId) {
        if (!account.equals(mapper.findAccount(digest(appId + ":" + openId)))) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ACCOUNT_MISMATCH", "请使用当前登录的微信账号");
        }
    }

    public String requireAccount(String authorization) {
        String accountId = mapper.authenticate(tokenHash(authorization));
        if (accountId == null) throw unauthorized();
        return accountId;
    }

    public void revoke(String authorization) {
        mapper.revoke(tokenHash(authorization));
    }

    private static String tokenHash(String header) {
        if (header == null || !BEARER.matcher(header).matches()) throw unauthorized();
        return digest(header.substring("Bearer ".length()));
    }

    private static ApiException unauthorized() {
        return new ApiException(HttpStatus.UNAUTHORIZED, "UNAUTHORIZED", "登录已过期，请重新登录");
    }

    private static String digest(String value) {
        try {
            var sha256 = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(sha256.digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }
}
