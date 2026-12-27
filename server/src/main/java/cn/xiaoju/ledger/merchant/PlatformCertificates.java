package cn.xiaoju.ledger.merchant;

import com.wechat.pay.java.core.certificate.AutoCertificateService;
import com.wechat.pay.java.core.certificate.CertificateProvider;
import com.wechat.pay.java.core.certificate.RSAAutoCertificateProvider;
import com.wechat.pay.java.core.exception.DecryptionException;
import com.wechat.pay.java.core.exception.HttpException;
import com.wechat.pay.java.core.exception.ServiceException;
import com.wechat.pay.java.core.util.PemUtil;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;

import static java.nio.charset.StandardCharsets.UTF_8;

/** 仅在商户从平台证书切换至微信支付公钥期间注册 SDK 的证书下载任务。 */
final class PlatformCertificates implements CertificateProvider, AutoCloseable {
    private static final Logger LOG = LoggerFactory.getLogger(PlatformCertificates.class);
    private final String merchantId;
    private final CertificateProvider source;

    PlatformCertificates(MerchantSettings settings, MerchantSettings.Keys keys,
                         RSAAutoCertificateProvider.Builder builder) {
        merchantId = settings.mchId();
        try {
            // 首次下载和后续定时更新均由微信支付 SDK 处理。商户 API 证书不能作为平台验签证书。
            source = builder.merchantId(merchantId).credential(keys.sdk().createCredential())
                    .apiV3Key(settings.apiV3Key().getBytes(UTF_8)).build();
            // 在部分商户上平台会返回空证书集合。此时不能误报已具备两种验签能力。
            var current = getAvailableCertificate();
            if (current == null || getCertificate(PemUtil.getSerialNumber(current)) == null) {
                throw new MerchantSettings.Invalid("找不到有效且序列号匹配的微信支付平台证书。请核对商户平台的证书状态，暂勿开始切换。");
            }
            LOG.info("微信支付公钥切换兼容已就绪，平台证书有效期至 {}", current.getNotAfter().toInstant());
        } catch (RuntimeException failure) {
            close();
            if (failure instanceof MerchantSettings.Invalid invalid) throw invalid;
            throw new MerchantSettings.Invalid("微信支付平台证书加载失败。" + hint(failure) + "暂勿开始公钥切换。");
        }
    }

    /** 只输出受控提示。SDK 异常可能包含请求头、响应报文和证书数据。 */
    private static String hint(RuntimeException failure) {
        if (failure instanceof ServiceException service) {
            return switch (service.getErrorCode()) {
                case "RESOURCE_NOT_EXISTS" -> "微信提示没有可用的平台证书，请核对商户是否已使用纯公钥模式。";
                case "NOT_ENOUGH" -> "平台证书已过期，请联系微信支付技术支持。";
                case "SIGN_ERROR" -> "请核对商户号、商户 API 证书及其私钥和服务器时钟。";
                case null, default -> "请核对商户平台的证书状态与接口权限。";
            };
        }
        if (failure instanceof DecryptionException) return "请核对服务器上的 APIv3 密钥是否与商户平台一致。";
        if (failure instanceof HttpException) return "请检查服务器到 api.mch.weixin.qq.com 的 HTTPS 连接。";
        return "请核对平台证书状态、商户资料、APIv3 密钥和服务器时钟。";
    }

    static boolean isSerial(String serial) {
        return serial != null && serial.matches("[A-F0-9]{1,64}");
    }

    @Override public X509Certificate getAvailableCertificate() {
        return valid(source.getAvailableCertificate());
    }

    @Override public X509Certificate getCertificate(String serial) {
        if (!isSerial(serial)) return null;
        // 按每份报文的序列号查找，允许微信轮换证书。拒绝过期、未生效和标识不一致的证书。
        var certificate = valid(source.getCertificate(serial));
        return certificate != null && serial.equals(PemUtil.getSerialNumber(certificate)) ? certificate : null;
    }

    private static X509Certificate valid(X509Certificate certificate) {
        if (certificate == null) return null;
        try {
            certificate.checkValidity();
            return certificate;
        } catch (CertificateException invalid) {
            return null;
        }
    }

    @Override public void close() {
        AutoCertificateService.unregister(merchantId, "RSA");
    }
}
