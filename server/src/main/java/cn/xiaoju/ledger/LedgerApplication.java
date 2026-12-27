package cn.xiaoju.ledger;

import cn.xiaoju.ledger.merchant.MerchantConfiguration;
import cn.xiaoju.ledger.merchant.MerchantSettings;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.WebApplicationType;
import org.springframework.boot.Banner;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.autoconfigure.SpringBootApplication;

import org.springframework.context.annotation.Bean;
import org.springframework.scheduling.annotation.EnableScheduling;

import java.time.Clock;
import java.util.Arrays;

@SpringBootApplication
@EnableScheduling
public class LedgerApplication {
    @Bean
    Clock clock() {
        return Clock.systemUTC();
    }

    public static void main(String[] args) {
        var flags = Arrays.asList(args);
        boolean offline = flags.contains("--check-wechat-pay");
        boolean platform = flags.contains("--check-wechat-pay-platform");
        if (offline || platform) {
            if (offline && platform) {
                System.err.println("请选择一项检查。离线检查与平台证书联网检查不能同时执行。");
                System.exit(2);
                return;
            }
            try {
                checkPayment(args, platform);
            } catch (MerchantSettings.Invalid invalid) {
                System.err.println(invalid.getMessage());
                System.exit(2);
            }
            return;
        }
        SpringApplication.run(LedgerApplication.class, args);
    }

    // 独立配置上下文不启动 MVC、数据库或业务任务。仅显式指定平台证书检查时才联网。
    @EnableConfigurationProperties(MerchantSettings.class)
    static class PaymentCheck {}

    private static void checkPayment(String[] args, boolean platform) {
        var check = new SpringApplication(PaymentCheck.class);
        check.setWebApplicationType(WebApplicationType.NONE);
        check.setBannerMode(Banner.Mode.OFF);
        check.setLogStartupInfo(false);
        try (var context = check.run(args)) {
            var config = context.getBean(MerchantSettings.class);
            var keys = config.loadKeys();
            if (platform) {
                MerchantConfiguration.checkPlatform(config, keys);
                return;
            }
            System.out.println("微信支付本机配置检查通过，未连接微信或数据库。实际商户绑定和密钥正确性仍需微信验证。");
            System.out.println(config.certificateTransition()
                    ? "公钥切换兼容已配置。平台证书尚未下载，需在支付开启后核对服务启动日志。"
                    : "已配置仅使用微信支付公钥验签。");
            System.out.println("支付开关 " + config.enabled() + "，允许新下单 " + (config.enabled() && config.acceptOrders()));
        }
    }
}
