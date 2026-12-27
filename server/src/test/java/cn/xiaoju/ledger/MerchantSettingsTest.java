package cn.xiaoju.ledger;

import cn.xiaoju.ledger.merchant.MerchantSettings;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Files;
import java.nio.file.Path;

import static org.junit.jupiter.api.Assertions.*;

class MerchantSettingsTest {
    @TempDir Path directory;

    @Test
    void directPublicKeyModeLoadsOfflineAndRejectsInvalidSecretsAndCallbacks() throws Exception {
        var cfg = new PayKeys(directory).settings();
        assertNotNull(cfg.loadKeys().sdk().createValidator());
        assertFalse(cfg.toString().contains(cfg.apiV3Key()));
        for (String secret : new String[]{"", "missing", "a".repeat(33), "?".repeat(32), "字".repeat(32)}) {
            var invalid = change(cfg, secret, cfg.notifyUrl());
            var error = assertThrows(IllegalStateException.class, invalid::loadKeys);
            assertTrue(error.getMessage().contains("APIv3"));
            if (!secret.isEmpty()) assertFalse(error.getMessage().contains(secret));
        }
        for (String url : new String[]{"http://example.invalid" + MerchantSettings.NOTIFY_PATH, "https://invalid",
                cfg.notifyUrl() + "?token=secret", cfg.notifyUrl() + "#x", "https://user@example.invalid" + MerchantSettings.NOTIFY_PATH}) {
            var invalid = change(cfg, cfg.apiV3Key(), url);
            var error = assertThrows(IllegalStateException.class, invalid::loadKeys);
            assertTrue(error.getMessage().contains("回调地址"));
        }
        Files.writeString(directory.resolve("apiclient_cert.pem"), "broken-certificate");
        assertThrows(IllegalStateException.class, cfg::loadKeys);
    }

    @Test
    void merchantPrivateKeyAndPlatformPublicKeyCannotBeInterchanged() throws Exception {
        var cfg = new PayKeys(directory).settings();
        Files.writeString(Path.of(cfg.privateKeyPath()), Files.readString(Path.of(cfg.publicKeyPath())));
        var error = assertThrows(IllegalStateException.class, cfg::loadKeys);
        assertFalse(error.getMessage().contains("BEGIN PUBLIC KEY"));
        assertFalse(error.getMessage().contains(cfg.apiV3Key()));
    }

    private MerchantSettings change(MerchantSettings valid, String secret, String url) {
        return new MerchantSettings(true, true, false, false, valid.mchId(), secret,
                valid.merchantSerialNumber(), valid.privateKeyPath(), valid.publicKeyId(), valid.publicKeyPath(), url);
    }
}
