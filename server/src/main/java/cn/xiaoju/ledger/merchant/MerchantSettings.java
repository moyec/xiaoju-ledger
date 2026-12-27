package cn.xiaoju.ledger.merchant;

import com.wechat.pay.java.core.RSAPublicKeyConfig;
import com.wechat.pay.java.core.util.PemUtil;
import org.springframework.boot.context.properties.ConfigurationProperties;

import java.net.URI;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.cert.CertificateException;
import java.security.interfaces.RSAPrivateKey;
import java.security.interfaces.RSAPublicKey;
import java.util.Locale;

/** APIv3 商户配置。私钥用于商户签名，微信支付公钥用于验签，APIv3 密钥用于解密回调。 */
@ConfigurationProperties(prefix = "wechat.merchant")
public record MerchantSettings(boolean enabled, boolean acceptOrders, boolean iosEnabled,
                               boolean certificateTransition,
                               String mchId, String apiV3Key, String merchantSerialNumber,
                               String privateKeyPath, String publicKeyId, String publicKeyPath,
                               String notifyUrl) {
    public static final String NOTIFY_PATH = "/api/v1/wechat-pay/notify";

    /** 只包含字段名称的提示，可安全用于命令行配置自检。 */
    public static final class Invalid extends IllegalStateException {
        Invalid(String message) { super(message); }
    }

    /** 同一次读取的公钥同时用于请求客户端和切换期验签，避免运行中重复打开 PEM 文件。 */
    public record Keys(RSAPublicKeyConfig sdk, RSAPublicKey publicKey) {
        @Override public String toString() { return "MerchantSettings.Keys[已隐藏]"; }
    }

    /** 只检查本机材料。即使开启切换，命令行自检也不会触发平台证书下载。 */
    public Keys loadKeys() {
        check(mchId != null && mchId.matches("[0-9]{1,32}"), "商户号（mch-id）");
        check(apiV3Key != null && apiV3Key.matches("[a-zA-Z0-9]{32}"), "32 位字母数字 APIv3 密钥（api-v3-key）");
        check(publicKeyId != null && publicKeyId.matches("PUB_KEY_ID_[0-9]{1,64}"), "微信支付公钥 ID（public-key-id）");
        check(isFile(privateKeyPath), "商户私钥文件（private-key-path）");
        check(isFile(publicKeyPath), "微信支付公钥文件（public-key-path）");
        check(validCallback(), "HTTPS 回调地址（notify-url）");
        RSAPrivateKey merchant;
        RSAPublicKey platform;
        try {
            merchant = (RSAPrivateKey) PemUtil.loadPrivateKeyFromPath(privateKeyPath);
            platform = (RSAPublicKey) PemUtil.loadPublicKeyFromPath(publicKeyPath);
        } catch (RuntimeException invalidKey) {
            // 不转发可能包含路径或密钥片段的底层异常。
            throw new Invalid("请检查商户私钥和微信支付公钥的 PEM 格式");
        }
        check(merchant.getModulus().bitLength() == 2048 && platform.getModulus().bitLength() == 2048
                && !merchant.getModulus().equals(platform.getModulus()), "商户私钥及平台公钥是否正确");
        var sdk = new RSAPublicKeyConfig.Builder().merchantId(mchId).apiV3Key(apiV3Key)
                .merchantSerialNumber(serial(merchant)).privateKey(merchant)
                .publicKeyId(publicKeyId).publicKey(platform).build();
        return new Keys(sdk, platform);
    }

    /** 有商户 API 证书时自动取序列号，并校验证书有效期和私钥配对。也支持直接填写序列号。 */
    private String serial(RSAPrivateKey merchant) {
        String configured = merchantSerialNumber == null ? "" : merchantSerialNumber.toUpperCase(Locale.ROOT);
        Path path = Path.of(privateKeyPath).resolveSibling("apiclient_cert.pem");
        if (Files.notExists(path)) {
            check(configured.matches("[A-F0-9]{1,64}"), "商户证书序列号（merchant-serial-number）或 apiclient_cert.pem");
            return configured;
        }
        String serial;
        RSAPublicKey certificateKey;
        try {
            var certificate = PemUtil.loadX509FromPath(path.toString());
            certificate.checkValidity();
            certificateKey = (RSAPublicKey) certificate.getPublicKey();
            serial = PemUtil.getSerialNumber(certificate);
        } catch (RuntimeException | CertificateException invalid) {
            throw new Invalid("请检查商户证书 apiclient_cert.pem 的有效期及格式");
        }
        check(merchant.getModulus().equals(certificateKey.getModulus()), "商户证书与私钥是否匹配");
        check(configured.isEmpty() || configured.equalsIgnoreCase(serial), "商户证书序列号");
        return serial.toUpperCase(Locale.ROOT);
    }

    private boolean validCallback() {
        if (notifyUrl == null || notifyUrl.length() > 256) return false;
        try {
            var uri = URI.create(notifyUrl);
            return "https".equals(uri.getScheme()) && uri.getHost() != null && uri.getUserInfo() == null
                    && NOTIFY_PATH.equals(uri.getRawPath()) && uri.getRawQuery() == null && uri.getFragment() == null;
        } catch (IllegalArgumentException invalid) {
            return false;
        }
    }

    private static boolean isFile(String value) {
        if (value == null) return false;
        try {
            var path = Path.of(value);
            return path.isAbsolute() && Files.isRegularFile(path) && Files.isReadable(path);
        } catch (IllegalArgumentException invalid) {
            return false;
        }
    }

    private static void check(boolean valid, String field) {
        if (!valid) throw new Invalid("微信支付配置有误，请检查" + field);
    }

    @Override public String toString() { return "MerchantSettings[已隐藏]"; }
}
