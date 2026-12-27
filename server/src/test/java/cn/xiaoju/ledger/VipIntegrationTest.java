package cn.xiaoju.ledger;

import cn.xiaoju.ledger.auth.SessionService;
import cn.xiaoju.ledger.feedback.FeedbackService;
import cn.xiaoju.ledger.auth.WeChatClient;
import cn.xiaoju.ledger.merchant.MerchantSettings;
import com.wechat.pay.java.core.auth.Validator;
import com.wechat.pay.java.core.certificate.RSAAutoCertificateProvider;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import java.util.HashMap;
import java.util.concurrent.ConcurrentHashMap;
import cn.xiaoju.ledger.api.ApiException;
import cn.xiaoju.ledger.wechat.WeChatApi;
import cn.xiaoju.ledger.vip.*;
import cn.xiaoju.ledger.reminder.*;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.core.JdbcTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.Map;
import java.util.concurrent.CompletableFuture;

import static org.junit.jupiter.api.Assertions.*;

/** 只有微信支付这一跳使用测试替身。订单、价格、鉴权、试用与续期均走真实服务和 MySQL。 */
@EnabledIfEnvironmentVariable(named = "XJ_INTEGRATION", matches = "true")
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "server.address=127.0.0.1", "wechat.app-secret=test-placeholder", "wechat.app-id=" + PayKeys.APP
})
@Import(VipIntegrationTest.TestPay.class)
class VipIntegrationTest {
    @TempDir static Path certificates;
    static PayKeys keys;

    @DynamicPropertySource
    static void configure(DynamicPropertyRegistry registry) {
        keys = new PayKeys(certificates);
        keys.configure(registry);
        registry.add("WX_MCH_UPLOAD_SHIPPING", () -> "true");
        registry.add("WX_MCH_CERTIFICATE_TRANSITION", () -> "true");
    }

    @TestConfiguration(proxyBeanMethods = false)
    static class TestPay {
        @Bean @Primary
        RSAAutoCertificateProvider.Builder localCertificates(ObjectMapper json) {
            return new RSAAutoCertificateProvider.Builder().httpClient(new LocalCertificateTransport(keys, json));
        }

        @Bean @Primary
        LocalPayTransport payment(MerchantSettings.Keys material, Validator validator, ObjectMapper json) {
            return new LocalPayTransport(material.sdk(), validator, keys, json);
        }

        @Bean @Primary
        WeChatClient localLogin(LocalPayTransport payment) {
            return code -> {
                if ("browser-buyer".equals(code)) payment.onBuyerCode.run();
                return "test-only-" + code;
            };
        }

        @Bean @Primary
        LocalShipping shipping(ObjectMapper json) { return new LocalShipping(json); }

        @Bean @Primary
        LocalMessage messages(SessionService sessions) { return new LocalMessage(sessions); }
    }

    static class LocalShipping extends WeChatApi {
        final ObjectMapper json;
        final Map<String, AtomicInteger> counts = new ConcurrentHashMap<>();
        final Map<String, JsonNode> bodies = new ConcurrentHashMap<>();
        volatile String failTrade = "";

        LocalShipping(ObjectMapper json) {
            super(PayKeys.APP, "test-only", json);
            this.json = json;
        }

        @Override public JsonNode send(String path, Object payload) {
            assertEquals("/wxa/sec/order/upload_shipping_info", path);
            assertFalse(org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive());
            var data = json.readTree(json.writeValueAsBytes(payload));
            var id = data.at("/order_key/transaction_id").asString();
            bodies.put(id, data);
            counts.computeIfAbsent(id, _ -> new AtomicInteger()).incrementAndGet();
            if (failTrade.equals(id)) throw ApiException.invalid("模拟上报失败");
            return json.readTree("{\"errcode\":0}");
        }
    }

    static class LocalMessage implements ReminderChannel {
        final SessionService sessions;
        final AtomicInteger sends = new AtomicInteger();
        LocalMessage(SessionService sessions) { this.sessions = sessions; }
        public String template() { return "local-template"; }
        public void bind(String id, String code) { sessions.checkIdentity(id, "test-only-" + code); }
        public void send(ReminderMapper.Row row) { sends.incrementAndGet(); }
    }

    @Autowired LocalPayTransport payment;
    @Autowired LocalShipping shipping;
    @Autowired OrderService orderService;
    @Autowired VipMapper vipMapper;
    @Autowired LocalMessage channel;
    @Autowired ReminderService reminder;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate db;
    @Autowired SessionService sessions;
    @Autowired FeedbackService feedback;
    @LocalServerPort int port;
    final HttpClient http = HttpClient.newHttpClient();

    JsonNode call(String token, String path, Object payload, int expected) {
        try {
            var builder = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/v1/vip" + path));
            if (token != null) builder.header("Authorization", "Bearer " + token);
            if (payload != null) builder.header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(payload)));
            var response = http.send(builder.build(), HttpResponse.BodyHandlers.ofString());
            assertEquals(expected, response.statusCode(), path + " " + response.body());
            if ("/plans".equals(path)) assertEquals("no-store",
                    response.headers().firstValue("Cache-Control").orElse(""));
            return json.readTree(response.body());
        } catch (Exception failure) {
            throw new AssertionError(failure);
        }
    }

    @Test
    void feedbackIsPrivateAndRetriedFollowUpsAreIdempotent() {
        var owner = sessions.create("test-only-feedback-owner").accountId();
        var other = sessions.create("test-only-feedback-other").accountId();
        var form = new FeedbackService.Form("feedback-100", "issue", "如何调整预算？");
        var item = feedback.submit(owner, form);
        assertTrue(feedback.mine(other, 0).items().isEmpty());
        var post = new FeedbackService.Post("follow-100", "还有一项补充");
        assertEquals("NO_FEEDBACK", assertThrows(ApiException.class, () ->
                feedback.conversation(other, item.id(), 0)).code());
        assertEquals("NO_FEEDBACK", assertThrows(ApiException.class, () ->
                feedback.follow(other, item.id(), post)).code());
        assertEquals("NO_FEEDBACK", assertThrows(ApiException.class, () ->
                feedback.read(other, item.id(), item.lastMessageId())).code());
        for (String invalid : java.util.List.of("  ", "字".repeat(501))) {
            assertThrows(ApiException.class, () ->
                    feedback.follow(owner, item.id(), new FeedbackService.Post("follow-101", invalid)));
        }
        // 两次并发重试应返回同一条记录，不能多写一条消息。
        var a = CompletableFuture.supplyAsync(() -> feedback.follow(owner, item.id(), post));
        var b = CompletableFuture.supplyAsync(() -> feedback.follow(owner, item.id(), post));
        assertEquals(a.join(), b.join());
        assertEquals(2, a.join().messageCount());
        assertEquals(a.join(), feedback.submit(owner, form));
        assertEquals("FEEDBACK_CHANGED", assertThrows(ApiException.class, () ->
                feedback.follow(owner, item.id(), new FeedbackService.Post("follow-100", "不同正文"))).code());
        var conversation = feedback.conversation(owner, item.id(), 0);
        assertEquals(java.util.List.of("如何调整预算？", "还有一项补充"),
                conversation.messages().stream().map(FeedbackService.Message::content).toList());
        assertTrue(conversation.messages().stream().allMatch(m -> "USER".equals(m.speaker())));
    }

    @Test
    void feedbackReadReceiptsCannotMoveBackwards() {
        var owner = sessions.create("test-only-unread-owner").accountId();
        var item = feedback.submit(owner, new FeedbackService.Form("feedback-102", "idea", "想看月报"));
        // 构造收到新消息的示例，验证列表、未读点和多设备的已读游标。
        db.update("INSERT INTO xj_feedback_message(feedback_id,speaker,author,request_id,content) " +
                "VALUES (?,'STAFF','fixture','fixture-01','可以看看统计页')", item.id());
        long mid = db.queryForObject("SELECT MAX(id) FROM xj_feedback_message WHERE feedback_id=?", Long.class, item.id());
        db.update("UPDATE xj_feedback SET last_message_id=?, message_count=2, state='ANSWERED' WHERE id=?", mid, item.id());
        assertTrue(feedback.recent(owner, 0).unread());
        assertTrue(feedback.conversation(owner, item.id(), 0).item().unread());
        feedback.read(owner, item.id(), mid);
        feedback.read(owner, item.id(), item.lastMessageId());
        assertFalse(feedback.recent(owner, 0).unread());
        assertEquals(mid, db.queryForObject("SELECT read_message_id FROM xj_feedback WHERE id=?", Long.class, item.id()));
    }

    @Test
    void singleUseNotificationCanBeCancelledAndNeverSendsTwice() {
        String id = sessions.create("test-only-timer").accountId();
        var request = new ReminderService.Request("timer", "09:20", "local-template", "receipt_01");
        var first = reminder.schedule(id, request);
        assertEquals("WAITING", first.state());
        assertEquals(first, reminder.schedule(id, request));
        assertEquals("NONE", reminder.cancel(id).state());
        assertThrows(cn.xiaoju.ledger.api.ApiException.class, () -> reminder.schedule(id,
                new ReminderService.Request("timer", "25:30", "local-template", "receipt_02")));
        assertThrows(cn.xiaoju.ledger.api.ApiException.class, () -> reminder.schedule(id,
                new ReminderService.Request("other", "14:30", "local-template", "receipt_03")));
        reminder.schedule(id, request);
        db.update("UPDATE xj_reminder SET due_at = UTC_TIMESTAMP(3) - INTERVAL 30 SECOND WHERE account_id = ?", id);
        int before = channel.sends.get();
        var concurrent = CompletableFuture.runAsync(reminder::sendDue);
        reminder.sendDue();
        concurrent.join();
        reminder.sendDue();
        assertEquals(before + 1, channel.sends.get());
        assertEquals("SENT", reminder.read(id).state());
        assertEquals("SENT", reminder.schedule(id, request).state());
    }

    @Test
    @EnabledIfEnvironmentVariable(named = "XJ_BROWSER_IT", matches = "true")
    void compiledPagesWithLiveDatabase() throws Exception {
        // 第一笔按 800 分购买。第二次点击购买后，在锁定套餐前模拟套餐价格发生变化。
        var count = new AtomicInteger();
        payment.onBuyerCode = () -> {
            if (count.incrementAndGet() == 3) {
                assertEquals(1, db.update("UPDATE xj_vip_plan SET price_fen=855 WHERE code='quarter'"));
            }
        };
        Path log = Path.of("target", "browser-integration.log");
        var test = new ProcessBuilder("node", "src/test/js/preview-live.cjs", String.valueOf(port))
                .redirectErrorStream(true).redirectOutput(log.toFile()).start();
        try {
            assertTrue(test.waitFor(90, TimeUnit.SECONDS), "本地页面联调超时");
            System.out.println(Files.readString(log));
            assertEquals(0, test.exitValue(), "会员和家庭账本页面联调失败");
            assertEquals(3, count.get(), "首次登录后只应有两次支付换码，旧报价不应自动重试");
            var account = sessions.create("test-only-browser-buyer").accountId();
            assertEquals(java.util.List.of(800), db.queryForList(
                    "SELECT amount_fen FROM xj_vip_order WHERE account_id = ?", Integer.class, account));
        } finally {
            if (test.isAlive()) test.destroy();
            payment.onBuyerCode = () -> {};
            db.update("UPDATE xj_vip_plan SET price_fen=800 WHERE code='quarter'");
        }
    }

    @Test
    void recheckAfterClosingAppUsesOrderSnapshotEvenWhenPlanChanges() {
        // 用户在发起支付后关闭小程序。旧订单按下单价格核账，前台下次进入则显示新价格。
        var login = sessions.create("test-only-recheck");
        var offer = orderService.plans().plans().stream().filter(p -> "year".equals(p.code())).findFirst().orElseThrow();
        var purchase = new OrderService.Purchase(offer.code(), offer.quote(), "background_01", "recheck");
        var checkout = orderService.create(login.accountId(), purchase);
        var number = checkout.order().orderNo();
        assertTrue(vipMapper.pending(PaymentGateway.WECHAT_PAY).stream().anyMatch(row -> row.orderNo().equals(number)));
        assertFalse(vipMapper.pending(0).stream().anyMatch(row -> row.orderNo().equals(number)));
        try {
            db.update("UPDATE xj_vip_plan SET price_fen = 1999 WHERE code = 'year'");
            assertEquals(1999, orderService.plans().plans().getLast().priceFen());
            payment.states.put(number, "SUCCESS");
            orderService.reconcile();
            var paid = vipMapper.order(login.accountId(), number);
            assertEquals(1800, paid.amountFen());
            assertEquals("PAID", paid.state());
            assertTrue(paid.delivered());
            assertFalse(vipMapper.pending(PaymentGateway.WECHAT_PAY).stream().anyMatch(row -> row.orderNo().equals(number)));
            orderService.reconcile();
            assertEquals(1, db.queryForObject("SELECT COUNT(*) FROM xj_vip_record WHERE order_no = ?",
                    Integer.class, number));
        } finally {
            db.update("UPDATE xj_vip_plan SET price_fen = 1800 WHERE code = 'year'");
        }
    }

    @Test
    void dynamicPriceAndSafePurchase() {
        var alice = sessions.create("test-only-buyer");
        var token = alice.token();
        var bob = sessions.create("test-only-stranger").token();
        call(null, "", null, 401);
        var catalog = call(null, "/plans", null, 200);
        assertEquals("WECHAT_PAY", catalog.get("paymentMethod").asString());
        assertTrue(catalog.get("verificationAvailable").asBoolean());
        assertTrue(catalog.get("paymentAvailable").asBoolean());
        assertFalse(catalog.get("iosAvailable").asBoolean());
        var plans = catalog.get("plans");
        assertEquals(3, plans.size());
        assertEquals(300, plans.get(0).get("priceFen").asInt());
        assertEquals(800, plans.get(1).get("priceFen").asInt());
        assertEquals(1800, plans.get(2).get("priceFen").asInt());
        assertFalse(plans.get(1).has("productId"));
        String quote = plans.get(1).get("quote").asString();
        var order = new OrderService.Purchase("quarter", quote, "request_001", "buyer");
        call(bob, "/orders", order, 403);
        call(token, "/orders", Map.of("amountFen", 1, "planCode", "quarter", "quote", quote,
                "requestId", "request_001", "code", "buyer"), 400);

        try {
            db.update("UPDATE xj_vip_plan SET price_fen = 855 WHERE code='quarter'");
            assertEquals(855, call(null, "/plans", null, 200).get("plans").get(1).get("priceFen").asInt());
            assertEquals("PRICE_CHANGED", call(token, "/orders", order, 409).get("code").asString());
            db.update("UPDATE xj_vip_plan SET enabled = 0 WHERE code='quarter'");
            assertEquals(2, call(null, "/plans", null, 200).get("plans").size());
            call(token, "/orders", order, 409);
        } finally {
            db.update("UPDATE xj_vip_plan SET price_fen = 800, enabled = 1 WHERE code='quarter'");
        }
        assertEquals(0, call(token, "/orders", null, 200).size());
        var trial = call(token, "/trial", Map.of(), 200);
        assertTrue(trial.get("active").asBoolean());
        assertFalse(trial.get("trialAvailable").asBoolean());
        long trialEnd = trial.get("expiresAt").asLong();
        call(token, "/trial", Map.of(), 409);
        var created = call(token, "/orders", order, 200);
        assertTrue(Math.abs(System.currentTimeMillis() - created.get("order").get("createdAt").asLong()) < 15000);
        assertTrue(Math.abs(trialEnd - System.currentTimeMillis() - 7 * 86400000L) < 15000);
        var number = created.get("order").get("orderNo").asString();
        var pay = created.get("payment");
        assertEquals(5, pay.size());
        assertEquals("prepay_id=wx" + number, pay.get("package").asString());
        assertEquals("RSA", pay.get("signType").asString());
        keys.verifyMerchant(String.join("\n", PayKeys.APP, pay.get("timeStamp").asString(),
                pay.get("nonceStr").asString(), pay.get("package").asString(), ""), pay.get("paySign").asString());
        var input = payment.prepayment(number);
        assertEquals(800, input.at("/amount/total").intValue());
        assertEquals("test-only-buyer", input.at("/payer/openid").asString());
        assertEquals(created.get("order"), call(token, "/orders", order, 200).get("order"));
        var path = "/orders/" + created.get("order").get("orderNo").asString() + "/confirm";
        call(bob, path, Map.of(), 404);
        assertEquals("PENDING", call(token, path, Map.of(), 200).get("state").asString());
        payment.states.put(number, "SUCCESS");
        payment.badSignatures.add(number);
        call(token, path, Map.of(), 502);
        payment.badSignatures.remove(number);
        payment.variation.put(number, -1);
        call(token, path, Map.of(), 502);
        payment.variation.remove(number);
        assertEquals(trialEnd, call(token, "", null, 200).get("expiresAt").asLong());

        var first = CompletableFuture.supplyAsync(() -> call(token, path, Map.of(), 200));
        var second = call(token, path, Map.of(), 200);
        assertEquals(first.join(), second);
        assertEquals("PAID", second.get("state").asString());
        long quarterEnd = call(token, "", null, 200).get("expiresAt").asLong();
        assertTrue(quarterEnd > trialEnd + 88L * 86400000);
        assertTrue(quarterEnd < trialEnd + 93L * 86400000);
        var renewal = call(token, "/orders", new OrderService.Purchase("quarter", quote, "request_002", "buyer"), 200);
        String path2 = "/orders/" + renewal.get("order").get("orderNo").asString() + "/confirm";
        var renewalNumber = renewal.get("order").get("orderNo").asString();
        payment.states.put(renewalNumber, "SUCCESS");
        call(token, path2, Map.of(), 200);
        assertTrue(call(token, "", null, 200).get("expiresAt").asLong() > quarterEnd);
        var notifications = new NoticeFixture(port, keys, json, http, payment);
        payment.states.put(renewalNumber, "REFUND");
        payment.states.put(number, "REFUND");
        notifications.send("REFUND.SUCCESS", notifications.refund(renewalNumber, 800), 204);
        notifications.send("REFUND.SUCCESS", notifications.refund(number, 800), 204);
        call(token, path2, Map.of(), 200);
        call(token, path2, Map.of(), 200);
        assertEquals(quarterEnd, call(token, "", null, 200).get("expiresAt").asLong());
        call(token, path, Map.of(), 200);
        assertEquals(trialEnd, call(token, "", null, 200).get("expiresAt").asLong());
        assertEquals(5, db.queryForObject("SELECT COUNT(*) FROM xj_vip_record WHERE account_id = ?",
                Integer.class, alice.accountId()));
        assertEquals(2, call(token, "/orders", null, 200).size());
        assertEquals(0, call(bob, "/orders", null, 200).size());
    }

    @Test
    void platformCertificateAndPublicKeyCanAlternateWithoutDuplicateMembership() {
        var fixture = new NoticeFixture(port, keys, json, http, payment);
        var session = sessions.create("test-only-transition");
        var user = session.token();
        String quote = call(null, "/plans", null, 200).at("/plans/0/quote").asString();
        // 模拟尚未开启公钥切换。预下单和查单都用平台证书签名。
        var purchase = new OrderService.Purchase("month", quote, "transition_01", "transition");
        var no = call(user, "/orders", purchase, 200).at("/order/orderNo").asString();
        var confirm = "/orders/" + no + "/confirm";
        assertTrue(payment.certificateOrders.contains(no));
        assertEquals("PENDING", call(user, confirm, Map.of(), 200).path("state").asString());
        payment.badSignatures.add(no);
        call(user, confirm, Map.of(), 502);
        payment.badSignatures.remove(no);

        var body = fixture.envelope("TRANSACTION.SUCCESS", payment.transaction(no, "SUCCESS"));
        var certificate = keys.certificateHeaders(body);
        var publicKey = keys.signedHeaders(body, 0);
        var mislabeled = new HashMap<>(certificate);
        for (var serial : new String[]{PayKeys.PUB_ID, "ABCDEF", PayKeys.SERIAL, "not-a-serial"}) {
            mislabeled.put("Wechatpay-Serial", serial);
            fixture.sendRaw(body, mislabeled, 401);
        }
        mislabeled = new HashMap<>(publicKey);
        mislabeled.put("Wechatpay-Serial", PayKeys.CERT_SERIAL);
        fixture.sendRaw(body, mislabeled, 401);
        fixture.sendRaw(body + " ", certificate, 401);
        assertEquals(0, records(no));
        assertFalse(call(user, "", null, 200).path("active").asBoolean());

        // 同一笔付款，两种签名分别投递。第二次通知不能重复发放时长。
        payment.states.put(no, "SUCCESS");
        fixture.sendRaw(body, certificate, 204);
        assertEquals(1, records(no));
        fixture.sendRaw(body, publicKey, 204);
        payment.certificateOrders.remove(no);
        assertEquals("PAID", call(user, confirm, Map.of(), 200).path("state").asString());
        assertEquals(1, records(no));
        assertTrue(call(user, "", null, 200).path("active").asBoolean());

        // 查单已经迁移至公钥，退款通知仍可能由旧平台证书签发。
        payment.states.put(no, "REFUND");
        var refund = fixture.envelope("REFUND.SUCCESS", fixture.refund(no, 300));
        fixture.sendRaw(refund, keys.certificateHeaders(refund), 204);
        fixture.sendRaw(refund, keys.signedHeaders(refund, 0), 204);
        assertEquals("REFUNDED", call(user, confirm, Map.of(), 200).path("state").asString());
        assertEquals(2, records(no));
        assertFalse(call(user, "", null, 200).path("active").asBoolean());
    }

    @Test
    void signedApiV3NoticesMustMatchOrderAndAreIdempotent() {
        var fixture = new NoticeFixture(port, keys, json, http, payment);
        var login = sessions.create("test-only-event");
        String user = login.token();
        String quote = call(null, "/plans", null, 200).at("/plans/0/quote").asString();
        var order = call(user, "/orders", new OrderService.Purchase("month", quote, "push_case1", "event"), 200);
        String no = order.at("/order/orderNo").asString();
        String event = "TRANSACTION.SUCCESS";
        var trade = payment.transaction(no, "SUCCESS");
        String signed = fixture.envelope(event, trade);
        var headers = keys.signedHeaders(signed, 0);
        fixture.sendRaw(signed, Map.of(), 401);
        fixture.sendRaw(signed + " ", headers, 401);
        fixture.sendRaw(signed, keys.signedHeaders(signed, -620), 401);
        fixture.sendRaw(signed, keys.signedHeaders(signed, 620), 401);
        var wrongKey = new HashMap<>(headers);
        wrongKey.put("Wechatpay-Serial", "PUB_KEY_ID_0000000000");
        fixture.sendRaw(signed, wrongKey, 401);
        var wrongType = new HashMap<>(headers);
        wrongType.put("Wechatpay-Signature-Type", "unsupported");
        fixture.sendRaw(signed, wrongType, 401);
        String corrupted = signed.replace("\"associated_data\":\"transaction\"", "\"associated_data\":\"other\"");
        assertNotEquals(signed, corrupted);
        fixture.sendRaw(corrupted, keys.signedHeaders(corrupted, 0), 401);
        fixture.sendRaw("not JSON", keys.signedHeaders("not JSON", 0), 401);
        fixture.sendRaw("x".repeat(65537), headers, 401);
        for (var mutation : Map.of("appid", "other-app", "mchid", "other-merchant", "trade_type", "APP",
                "transaction_id", "", "amount", Map.of("total", 1, "currency", "CNY")).entrySet()) {
            var changed = new HashMap<>(trade);
            changed.put(mutation.getKey(), mutation.getValue());
            fixture.send(event, changed, 502);
        }
        var incompatible = new HashMap<>(trade);
        incompatible.put("amount", Map.of("total", 300, "currency", "USD"));
        fixture.send(event, incompatible, 502);
        incompatible = new HashMap<>(trade);
        incompatible.put("payer", Map.of("openid", "not-the-buyer"));
        fixture.send(event, incompatible, 403);
        fixture.send(event, payment.transaction(no, "NOTPAY"), 400);
        assertFalse(call(user, "", null, 200).get("active").asBoolean());

        // 同一密文并发投递，主动查单也已成功，只发放一次。
        payment.states.put(no, "SUCCESS");
        var path = "/orders/" + no + "/confirm";
        var first = CompletableFuture.runAsync(() -> fixture.sendRaw(signed, headers, 204));
        var second = CompletableFuture.runAsync(() -> call(user, path, Map.of(), 200));
        fixture.sendRaw(signed, headers, 204);
        first.join();
        second.join();
        long end = call(user, "", null, 200).get("expiresAt").asLong();
        assertTrue(end > System.currentTimeMillis());
        assertEquals(1, records(no));
        assertEquals(payment.trade(no), vipMapper.order(login.accountId(), no).tradeNo());
        var wrongTrade = new HashMap<>(trade);
        wrongTrade.put("transaction_id", "1234567890123");
        fixture.send(event, wrongTrade, 502);

        payment.states.put(no, "REFUND");
        var unrelated = fixture.refund(no, 300);
        unrelated.put("mchid", "1800000002");
        fixture.send("REFUND.SUCCESS", unrelated, 400);
        var failed = fixture.refund(no, 300);
        failed.put("refund_status", "CLOSED");
        fixture.send("REFUND.CLOSED", failed, 204);
        fixture.send("REFUND.SUCCESS", failed, 400);
        assertEquals("PAID", call(user, path, Map.of(), 200).path("state").asString());
        var partial = fixture.refund(no, 100);
        fixture.send("REFUND.SUCCESS", partial, 204);
        fixture.send("REFUND.SUCCESS", partial, 204);
        partial.put("amount", Map.of("total", 300, "refund", 200));
        fixture.send("REFUND.SUCCESS", partial, 400);
        fixture.send("REFUND.SUCCESS", fixture.refund(no, 201), 400);
        assertEquals("PAID", call(user, path, Map.of(), 200).path("state").asString());
        fixture.send("REFUND.SUCCESS", fixture.refund(no, 200), 204);
        assertEquals(end, call(user, "", null, 200).path("expiresAt").asLong());
        assertEquals("REFUNDED", call(user, path, Map.of(), 200).path("state").asString());
        fixture.sendRaw(signed, headers, 204);
        assertFalse(call(user, "", null, 200).path("active").asBoolean());
        assertEquals(2, db.queryForObject("SELECT COUNT(*) FROM xj_vip_refund WHERE order_no = ?", Integer.class, no));
        assertEquals(2, records(no));
    }

    private int records(String number) {
        return db.queryForObject("SELECT COUNT(*) FROM xj_vip_record WHERE order_no = ?", Integer.class, number);
    }

    @Test
    void fullRefundBeforePaymentCannotActivateMembership() {
        var fixture = new NoticeFixture(port, keys, json, http, payment);
        var login = sessions.create("test-only-out-of-order");
        String token = login.token();
        String quote = call(null, "/plans", null, 200).at("/plans/0/quote").asString();
        var purchase = new OrderService.Purchase("month", quote, "reverse_order01", "out-of-order");
        String no = call(token, "/orders", purchase, 200).at("/order/orderNo").asString();
        fixture.send("REFUND.SUCCESS", fixture.refund(no, 300), 204);
        fixture.send("TRANSACTION.SUCCESS", payment.transaction(no, "SUCCESS"), 204);
        var path = "/orders/" + no + "/confirm";
        payment.states.put(no, "SUCCESS");
        assertEquals("PENDING", call(token, path, Map.of(), 200).path("state").asString());
        assertEquals(0, records(no));
        payment.states.put(no, "REFUND");
        assertEquals("REFUNDED", call(token, path, Map.of(), 200).path("state").asString());
        assertFalse(call(token, "", null, 200).path("active").asBoolean());
        assertEquals(0, records(no));
        assertTrue(call(token, "/orders", purchase, 200).path("payment").isNull());
    }

    @Test
    void merchantChannelDoesNotSettleLegacyOrders() {
        var fixture = new NoticeFixture(port, keys, json, http, payment);
        var login = sessions.create("test-only-legacy");
        var plan = orderService.plans().plans().getFirst();
        var request = new OrderService.Purchase("month", plan.quote(), "legacy_pay01", "legacy");
        String no = orderService.create(login.accountId(), request).order().orderNo();
        db.update("UPDATE xj_vip_order SET environment = 0 WHERE order_no = ?", no);
        assertFalse(orderService.orders(login.accountId()).getFirst().verifiable());
        payment.states.put(no, "SUCCESS");
        fixture.send("TRANSACTION.SUCCESS", payment.transaction(no, "SUCCESS"), 400);
        fixture.send("REFUND.SUCCESS", fixture.refund(no, 300), 400);
        call(login.token(), "/orders/" + no + "/confirm", Map.of(), 502);
        call(login.token(), "/orders", request, 409);
        assertFalse(vipMapper.pending(PaymentGateway.WECHAT_PAY).stream().anyMatch(o -> o.orderNo().equals(no)));
        assertEquals(0, records(no));
    }

    @Test
    void shippingAfterCommitCanRetryWithoutDoubleGrant() {
        var buyer = sessions.create("test-only-deliver");
        String id = buyer.accountId();
        var plan = orderService.plans().plans().getFirst();
        var request = new OrderService.Purchase(plan.code(), plan.quote(), "ship_order01", "deliver");
        String no = orderService.create(id, request).order().orderNo();
        String trade = payment.trade(no);
        var fixture = new NoticeFixture(port, keys, json, http, payment);
        var notice = payment.transaction(no, "SUCCESS");
        fixture.send("TRANSACTION.SUCCESS", notice, 204);
        assertEquals("PAID", vipMapper.order(id, no).state());
        assertEquals(1, records(no));
        assertFalse(shipping.counts.containsKey(trade));
        assertFalse(vipMapper.order(id, no).delivered());

        payment.states.put(no, "SUCCESS");
        shipping.failTrade = trade;
        try {
            orderService.reconcile();
            assertFalse(vipMapper.order(id, no).delivered());
            assertEquals(1, shipping.counts.get(trade).get());
            assertTrue(call(buyer.token(), "", null, 200).path("active").asBoolean());
        } finally {
            shipping.failTrade = "";
        }
        db.update("UPDATE xj_vip_order SET checked_at = UTC_TIMESTAMP(3) - INTERVAL 6 MINUTE WHERE order_no = ?", no);
        var otherWorker = CompletableFuture.runAsync(orderService::reconcile);
        orderService.reconcile();
        otherWorker.join();
        fixture.send("TRANSACTION.SUCCESS", notice, 204);
        orderService.reconcile();
        assertEquals(1, records(no));
        assertEquals(2, shipping.counts.get(trade).get());
        assertTrue(vipMapper.order(id, no).delivered());
        var body = shipping.bodies.get(trade);
        assertEquals(2, body.at("/order_key/order_number_type").intValue());
        assertEquals(1, body.path("delivery_mode").intValue());
        assertEquals(3, body.path("logistics_type").intValue());
        assertEquals("test-only-deliver", body.at("/payer/openid").asString());
        assertTrue(body.at("/shipping_list/0/item_desc").asString().contains("月度"));
        assertTrue(body.path("upload_time").asString().endsWith("+08:00"));
        assertEquals(0, db.queryForObject("SELECT COUNT(*) FROM xj_wechat_contact WHERE account_id=?", Integer.class, id));
    }

    @Test
    void expiredOrdersCloseOnlyAfterWechatConfirmsNotPaid() {
        var login = sessions.create("test-only-expire");
        var id = login.accountId();
        var plan = orderService.plans().plans().getFirst();
        var initial = new OrderService.Purchase(plan.code(), plan.quote(), "expire_order01", "expire");
        String normal = orderService.create(id, initial).order().orderNo();
        assertEquals("PENDING", orderService.confirm(id, normal).state());
        assertFalse(payment.closed.contains(normal));
        db.update("UPDATE xj_vip_order SET created_at = UTC_TIMESTAMP(3) - INTERVAL 16 MINUTE WHERE order_no=?", normal);
        call(login.token(), "/orders", initial, 400);
        payment.states.put(normal, "USERPAYING");
        assertEquals("PENDING", orderService.confirm(id, normal).state());
        assertFalse(payment.closed.contains(normal));
        payment.states.put(normal, "NOTPAY");
        assertEquals("CLOSED", orderService.confirm(id, normal).state());
        assertTrue(payment.closed.contains(normal));
        assertEquals(0, records(normal));

        String raced = orderService.create(id,
                new OrderService.Purchase(plan.code(), plan.quote(), "expire_order02", "expire")).order().orderNo();
        db.update("UPDATE xj_vip_order SET created_at = UTC_TIMESTAMP(3) - INTERVAL 16 MINUTE WHERE order_no=?", raced);
        payment.payOnClose.add(raced);
        assertEquals("PAID", orderService.confirm(id, raced).state());
        assertFalse(payment.closed.contains(raced));
        assertEquals(1, records(raced));
    }
}
