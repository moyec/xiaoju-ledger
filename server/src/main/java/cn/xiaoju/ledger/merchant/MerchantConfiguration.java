package cn.xiaoju.ledger.merchant;

import cn.xiaoju.ledger.auth.SessionService;
import cn.xiaoju.ledger.auth.WeChatClient;
import cn.xiaoju.ledger.wechat.WeChatApi;
import com.wechat.pay.java.core.auth.Validator;
import com.wechat.pay.java.core.auth.WechatPay2Validator;
import com.wechat.pay.java.core.certificate.RSAAutoCertificateProvider;
import com.wechat.pay.java.core.cipher.RSAVerifier;
import com.wechat.pay.java.core.cipher.Verifier;
import com.wechat.pay.java.core.http.DefaultHttpClientBuilder;
import com.wechat.pay.java.core.http.HttpClient;
import com.wechat.pay.java.core.notification.NotificationParser;
import com.wechat.pay.java.service.payments.jsapi.JsapiServiceExtension;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.time.Clock;
import java.util.Map;

/** 开启后校验完整商户配置并创建单例 SDK。关闭时不读支付密钥文件，也没有匿名回调。 */
@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(prefix = "wechat.merchant", name = "enabled", havingValue = "true")
@EnableConfigurationProperties(MerchantSettings.class)
public class MerchantConfiguration {
    @Bean
    MerchantSettings.Keys merchantKeys(MerchantSettings settings) {
        return settings.loadKeys();
    }

    private static DefaultHttpClientBuilder clientBuilder() {
        return new DefaultHttpClientBuilder().connectTimeoutMs(3000)
                .readTimeoutMs(6000).writeTimeoutMs(6000).disableRetryOnConnectionFailure();
    }

    @Bean
    @ConditionalOnProperty(prefix = "wechat.merchant", name = "certificate-transition", havingValue = "true")
    static RSAAutoCertificateProvider.Builder certificateSource() {
        return new RSAAutoCertificateProvider.Builder().httpClientBuilder(clientBuilder());
    }

    @Bean
    @ConditionalOnProperty(prefix = "wechat.merchant", name = "certificate-transition", havingValue = "true")
    PlatformCertificates platformCertificates(MerchantSettings settings, MerchantSettings.Keys keys,
                                              RSAAutoCertificateProvider.Builder source) {
        return new PlatformCertificates(settings, keys, source);
    }

    /** 可在重启服务前单独验证平台证书下载，不注册支付业务、数据源或 HTTP 服务。 */
    public static void checkPlatform(MerchantSettings settings, MerchantSettings.Keys keys) {
        if (!settings.certificateTransition()) {
            throw new MerchantSettings.Invalid("仅切换期需要检查平台证书。未启用 certificate-transition，已跳过联网。");
        }
        try (var certificates = new PlatformCertificates(settings, keys, certificateSource())) {
            System.out.println("微信支付平台证书下载和解密通过，未下单、未修改商户平台设置。");
        }
    }

    @Bean
    Verifier merchantVerifier(MerchantSettings settings, MerchantSettings.Keys keys,
                              ObjectProvider<PlatformCertificates> certificates) {
        if (!settings.certificateTransition()) return keys.sdk().createVerifier();
        // SDK 发送请求时固定声明公钥 ID，收到报文后按 Wechatpay-Serial 精确选择公钥或平台证书。
        return new RSAVerifier(keys.publicKey(), settings.publicKeyId(), certificates.getObject());
    }

    @Bean
    Validator merchantValidator(Verifier verifier) {
        return new WechatPay2Validator(verifier);
    }

    @Bean
    HttpClient wechatPayClient(MerchantSettings.Keys keys, Validator validator) {
        return clientBuilder().credential(keys.sdk().createCredential()).validator(validator).build();
    }

    @Bean
    MerchantPayment merchantPayment(@Value("${wechat.app-id}") String appId, MerchantSettings settings,
                                    MerchantSettings.Keys keys, HttpClient transport,
                                    WeChatClient login, SessionService sessions) {
        var jsapi = new JsapiServiceExtension.Builder().config(keys.sdk()).httpClient(transport).build();
        return new MerchantPayment(appId, settings, jsapi, login, sessions);
    }

    @Bean
    @ConditionalOnProperty(prefix = "wechat.merchant", name = "upload-shipping", havingValue = "true")
    MembershipDelivery membershipDelivery(WeChatApi api, Clock clock) {
        return new MembershipDelivery(api, clock);
    }

    @Bean
    NotificationParser merchantParser(MerchantSettings.Keys keys, Verifier verifier) {
        // 回调与 API 应答共享同一个验签器，验签成功后由 SDK 使用 APIv3 密钥解密。
        var sdk = keys.sdk();
        return new NotificationParser(Map.of(sdk.getSignType(), verifier),
                Map.of(sdk.getCipherType(), sdk.createAeadCipher()));
    }
}
