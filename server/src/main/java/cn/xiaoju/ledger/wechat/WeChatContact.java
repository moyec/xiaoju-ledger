package cn.xiaoju.ledger.wechat;

import cn.xiaoju.ledger.api.ApiException;
import cn.xiaoju.ledger.auth.SessionService;
import cn.xiaoju.ledger.auth.WeChatClient;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import java.nio.ByteBuffer;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.Base64;

import static java.nio.charset.StandardCharsets.UTF_8;

/** 普通同步仍只用身份摘要。仅订阅时保存投递所需的加密身份。 */
@Service
public class WeChatContact {
    private final ContactMapper mapper;
    private final SessionService sessions;
    private final WeChatClient wechat;
    private final SecretKeySpec key;
    private final SecureRandom random = new SecureRandom();

    public WeChatContact(ContactMapper mapper, SessionService sessions, WeChatClient wechat,
                         @Value("${wechat.contact-key:}") String encoded) {
        this.mapper = mapper;
        this.sessions = sessions;
        this.wechat = wechat;
        byte[] bytes = Base64.getDecoder().decode(encoded);
        if (bytes.length != 0 && bytes.length != 32) throw new IllegalStateException("请检查微信身份加密密钥长度");
        key = bytes.length == 0 ? null : new SecretKeySpec(bytes, "AES");
    }

    public boolean configured() {
        return key != null;
    }

    public String bind(String account, String code) {
        if (!configured()) throw unavailable();
        if (code == null || code.isBlank() || code.length() > 256) throw ApiException.invalid("微信登录凭证无效");
        var identity = wechat.exchange(code);
        sessions.checkIdentity(account, identity.openId());
        byte[] nonce = new byte[12];
        random.nextBytes(nonce);
        byte[] payload = crypt(Cipher.ENCRYPT_MODE, account, nonce, identity.openId().getBytes(UTF_8));
        mapper.store(account, ByteBuffer.allocate(nonce.length + payload.length).put(nonce).put(payload).array());
        return identity.sessionKey();
    }

    public String openId(String account) {
        var stored = mapper.encrypted(account);
        if (!configured() || stored == null || stored.length <= 28) throw unavailable();
        byte[] nonce = new byte[12];
        byte[] data = new byte[stored.length - 12];
        ByteBuffer.wrap(stored).get(nonce).get(data);
        return new String(crypt(Cipher.DECRYPT_MODE, account, nonce, data), UTF_8);
    }

    private byte[] crypt(int mode, String account, byte[] nonce, byte[] data) {
        try {
            var cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(mode, key, new GCMParameterSpec(128, nonce));
            cipher.updateAAD(account.getBytes(UTF_8));
            return cipher.doFinal(data);
        } catch (GeneralSecurityException failure) {
            throw unavailable();
        }
    }

    static ApiException unavailable() {
        return new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "WX_NOT_READY", "微信服务尚未就绪，请稍后重试");
    }
}
