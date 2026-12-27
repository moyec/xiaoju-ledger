package cn.xiaoju.ledger;

import cn.xiaoju.ledger.auth.SessionService;
import cn.xiaoju.ledger.auth.WeChatClient;
import cn.xiaoju.ledger.merchant.MerchantConfiguration;
import cn.xiaoju.ledger.merchant.MerchantSettings;
import com.wechat.pay.java.core.auth.Validator;
import com.wechat.pay.java.core.certificate.RSAAutoCertificateProvider;
import com.wechat.pay.java.core.http.HttpHeaders;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import tools.jackson.databind.ObjectMapper;

import java.nio.file.Path;

import static org.junit.jupiter.api.Assertions.*;

/** 仅启动支付配置上下文。所有证书请求都由测试客户端拦截，不访问微信。 */
class MerchantTransitionTest {
    @TempDir Path root;

    private ApplicationContextRunner context(PayKeys keys, LocalCertificateTransport transport) {
        var settings = keys.settings();
        return new ApplicationContextRunner().withUserConfiguration(MerchantConfiguration.class)
                .withPropertyValues("wechat.app-id=" + PayKeys.APP, "wechat.merchant.enabled=true",
                        "wechat.merchant.mch-id=" + settings.mchId(), "wechat.merchant.api-v3-key=" + settings.apiV3Key(),
                        "wechat.merchant.private-key-path=" + settings.privateKeyPath(),
                        "wechat.merchant.merchant-serial-number=" + settings.merchantSerialNumber(),
                        "wechat.merchant.public-key-id=" + settings.publicKeyId(),
                        "wechat.merchant.public-key-path=" + settings.publicKeyPath(),
                        "wechat.merchant.notify-url=" + settings.notifyUrl())
                .withBean(WeChatClient.class, () -> code -> { throw new AssertionError("禁止发起登录"); })
                .withBean(SessionService.class, () -> new SessionService(null, PayKeys.APP))
                .withBean("localSource", RSAAutoCertificateProvider.Builder.class,
                        () -> new RSAAutoCertificateProvider.Builder().httpClient(transport),
                        definition -> definition.setPrimary(true));
    }

    @Test
    void afterCutoverOnlyPublicKeyWorksAndCertificateRefreshStops() {
        var keys = new PayKeys(root);
        var download = new LocalCertificateTransport(keys, new ObjectMapper());
        var app = context(keys, download);
        var message = "{\"trade_state\":\"SUCCESS\"}";
        var publicHeaders = new HttpHeaders(keys.signedHeaders(message, 0));
        var certHeaders = new HttpHeaders(keys.certificateHeaders(message));
        app.withPropertyValues("wechat.merchant.certificate-transition=true").run(ctx -> {
            assertNull(ctx.getStartupFailure());
            var validator = ctx.getBean(Validator.class);
            assertEquals(PayKeys.PUB_ID, validator.getSerialNumber());
            assertTrue(validator.validate(publicHeaders, message));
            assertTrue(validator.validate(certHeaders, message));
            assertFalse(validator.validate(certHeaders, message + " "));
            assertEquals(1, download.downloads.get());
        });
        app.run(ctx -> {
            assertNull(ctx.getStartupFailure());
            var validator = ctx.getBean(Validator.class);
            assertEquals(PayKeys.PUB_ID, validator.getSerialNumber());
            assertTrue(validator.validate(publicHeaders, message));
            assertFalse(validator.validate(certHeaders, message));
            assertFalse(ctx.containsBean("platformCertificates"));
            assertEquals(1, download.downloads.get(), "切回纯公钥后禁止继续下载平台证书");
        });
    }

    @Test
    void cannotStartTransitionWithoutAUsablePlatformCertificate() {
        var keys = new PayKeys(root);
        var empty = new LocalCertificateTransport(keys, "{\"data\":[]}");
        context(keys, empty).withPropertyValues("wechat.merchant.certificate-transition=true").run(ctx -> {
            var error = ctx.getStartupFailure();
            assertNotNull(error);
            assertInstanceOf(MerchantSettings.Invalid.class, org.springframework.core.NestedExceptionUtils.getMostSpecificCause(error));
            assertFalse(error.getMessage().contains(keys.settings().apiV3Key()));
            assertEquals(1, empty.downloads.get());
        });
    }

    @Test
    void incorrectApiKeyStopsCertificateDecryptionAndLeavesSecretsOutOfErrors() {
        var keys = new PayKeys(root);
        var download = new LocalCertificateTransport(keys, new ObjectMapper());
        String wrong = "W".repeat(32);
        context(keys, download).withPropertyValues("wechat.merchant.certificate-transition=true",
                "wechat.merchant.api-v3-key=" + wrong).run(ctx -> {
            var error = ctx.getStartupFailure();
            assertNotNull(error);
            var cause = org.springframework.core.NestedExceptionUtils.getMostSpecificCause(error);
            assertInstanceOf(MerchantSettings.Invalid.class, cause);
            assertTrue(cause.getMessage().contains("APIv3"));
            assertFalse(error.getMessage().contains(wrong));
            assertFalse(error.getMessage().contains("ciphertext"));
            assertEquals(1, download.downloads.get());
        });
    }

    @Test
    void disablingPaymentNeverFetchesCertificatesEvenWithTransitionConfigured() {
        var keys = new PayKeys(root);
        var empty = new LocalCertificateTransport(keys, "{\"data\":[]}");
        context(keys, empty).withPropertyValues("wechat.merchant.enabled=false",
                "wechat.merchant.certificate-transition=true").run(ctx -> {
            assertNull(ctx.getStartupFailure());
            assertFalse(ctx.containsBean("merchantVerifier"));
            assertEquals(0, empty.downloads.get());
        });
    }
}
