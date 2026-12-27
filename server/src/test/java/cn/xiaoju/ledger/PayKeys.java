package cn.xiaoju.ledger;

import cn.xiaoju.ledger.merchant.MerchantSettings;
import org.springframework.test.context.DynamicPropertyRegistry;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.*;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** 每次运行创建互相独立的商户和平台密钥。正式配置、商户私钥和 APIv3 密钥都不参与。 */
final class PayKeys {
    static final String APP = "test-app-id";
    static final String MCH = "1900000001";
    static final String SERIAL = "123456789ABCDEF0123456789ABCDEF012345678";
    static final String CERT_SERIAL = "A44C";
    static final String PUB_ID = "PUB_KEY_ID_0111111111111111111111111111111111";
    static final String CALLBACK = "https://example.invalid" + MerchantSettings.NOTIFY_PATH;
    private final KeyPair merchant;
    private final KeyPair platform;
    private final KeyPair legacy;
    private final String secret;
    private final Path privateFile;
    private final Path publicFile;

    PayKeys(Path root) {
        try {
            var gen = KeyPairGenerator.getInstance("RSA");
            gen.initialize(2048);
            merchant = gen.generateKeyPair();
            platform = gen.generateKeyPair();
            legacy = gen.generateKeyPair();
            byte[] random = new byte[16];
            new SecureRandom().nextBytes(random);
            secret = HexFormat.of().formatHex(random);
            privateFile = Files.writeString(root.resolve("apiclient_key.pem"), pem("PRIVATE", merchant.getPrivate()));
            publicFile = Files.writeString(root.resolve("pub_key.pem"), pem("PUBLIC", platform.getPublic()));
        } catch (IOException | GeneralSecurityException failure) {
            throw new IllegalStateException(failure);
        }
    }

    void configure(DynamicPropertyRegistry registry) {
        registry.add("WX_MCH_ENABLED", () -> "true");
        registry.add("WX_MCH_ACCEPT_ORDERS", () -> "true");
        registry.add("WX_MCH_ID", () -> MCH);
        registry.add("WX_MCH_API_V3_KEY", () -> secret);
        registry.add("WX_MCH_CERT_SERIAL", () -> SERIAL);
        registry.add("WX_MCH_PRIVATE_KEY_PATH", privateFile::toString);
        registry.add("WX_PAY_PUBLIC_KEY_ID", () -> PUB_ID);
        registry.add("WX_PAY_PUBLIC_KEY_PATH", publicFile::toString);
        registry.add("WX_MCH_NOTIFY_URL", () -> CALLBACK);
    }

    MerchantSettings settings() {
        return new MerchantSettings(true, true, false, false, MCH, secret, SERIAL, privateFile.toString(), PUB_ID,
                publicFile.toString(), CALLBACK);
    }

    private static String pem(String type, Key key) {
        return "-----BEGIN " + type + " KEY-----\n" +
                Base64.getMimeEncoder(64, new byte[]{'\n'}).encodeToString(key.getEncoded()) +
                "\n-----END " + type + " KEY-----\n";
    }

    void verifyMerchant(String body, String signature) {
        try {
            var rsa = Signature.getInstance("SHA256withRSA");
            rsa.initVerify(merchant.getPublic());
            rsa.update(body.getBytes(UTF_8));
            assertTrue(rsa.verify(Base64.getDecoder().decode(signature)), "商户签名无效");
        } catch (GeneralSecurityException error) {
            throw new AssertionError(error);
        }
    }

    /** 只在需要兼容验签的用例中创建测试平台证书。密钥从标准输入传给 OpenSSL。 */
    String platformCertificate() {
        try {
            var process = new ProcessBuilder("openssl", "req", "-x509", "-new", "-key", "/dev/stdin",
                    "-days", "1", "-set_serial", "0x" + CERT_SERIAL, "-subj", "/CN=local-platform-test").start();
            try (var input = process.getOutputStream()) {
                input.write(pem("PRIVATE", legacy.getPrivate()).getBytes(UTF_8));
            }
            if (!process.waitFor(10, TimeUnit.SECONDS)) {
                process.destroyForcibly();
                throw new AssertionError("生成测试平台证书超时");
            }
            if (process.exitValue() != 0) throw new AssertionError("生成测试平台证书失败");
            return new String(process.getInputStream().readAllBytes(), UTF_8);
        } catch (IOException | InterruptedException error) {
            throw new AssertionError(error);
        }
    }

    Map<String, String> signedHeaders(String body, int offsetSeconds) {
        return signedHeaders(body, offsetSeconds, platform, PUB_ID);
    }

    Map<String, String> certificateHeaders(String body) {
        return signedHeaders(body, 0, legacy, CERT_SERIAL);
    }

    private Map<String, String> signedHeaders(String body, int offsetSeconds, KeyPair signer, String id) {
        try {
            String timestamp = Long.toString(Instant.now().getEpochSecond() + offsetSeconds);
            String nonce = UUID.randomUUID().toString().replace("-", "");
            var rsa = Signature.getInstance("SHA256withRSA");
            rsa.initSign(signer.getPrivate());
            rsa.update((timestamp + "\n" + nonce + "\n" + body + "\n").getBytes(UTF_8));
            return Map.of("Wechatpay-Serial", id, "Wechatpay-Nonce", nonce, "Wechatpay-Timestamp", timestamp,
                    "Wechatpay-Signature", Base64.getEncoder().encodeToString(rsa.sign()));
        } catch (GeneralSecurityException error) {
            throw new AssertionError(error);
        }
    }

    String encrypt(String aad, String nonce, String plain) {
        try {
            var cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(secret.getBytes(UTF_8), "AES"),
                    new GCMParameterSpec(128, nonce.getBytes(UTF_8)));
            cipher.updateAAD(aad.getBytes(UTF_8));
            return Base64.getEncoder().encodeToString(cipher.doFinal(plain.getBytes(UTF_8)));
        } catch (GeneralSecurityException error) {
            throw new AssertionError(error);
        }
    }
}
