package cn.xiaoju.ledger;

import cn.xiaoju.ledger.auth.WeChatClient;
import cn.xiaoju.ledger.auth.SessionService;
import cn.xiaoju.ledger.book.*;
import cn.xiaoju.ledger.space.*;
import cn.xiaoju.ledger.vip.Membership;
import cn.xiaoju.ledger.wechat.ContactMapper;
import cn.xiaoju.ledger.wechat.WeChatContact;
import cn.xiaoju.ledger.api.ApiException;
import java.time.LocalDate;
import java.util.Map;
import java.util.Base64;
import java.util.concurrent.CompletableFuture;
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

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;

/** 由 scripts/test_mysql.py 启动临时数据库。测试时只有微信换码被替换。 */
@EnabledIfEnvironmentVariable(named = "XJ_INTEGRATION", matches = "true")
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "server.address=127.0.0.1", "wechat.app-secret=test-placeholder"
})
@Import(LedgerIntegrationTest.TestLogin.class)
class LedgerIntegrationTest {
    @TestConfiguration(proxyBeanMethods = false)
    static class TestLogin {
        @Bean
        @Primary
        WeChatClient testClient() {
            return code -> "test-only-" + code;
        }
    }

    @LocalServerPort
    int port;

    @Autowired
    JdbcTemplate database;

    @Test
    void ledgerDataIsStoredInRelationalTables() {
        assertEquals(List.of(
                "xj_account",
                "xj_app_setting",
                "xj_asset",
                "xj_book_goal",
                "xj_book_invite",
                "xj_book_member",
                "xj_book_space",
                "xj_budget",
                "xj_budget_part",
                "xj_category",
                "xj_cycle",
                "xj_feedback",
                "xj_feedback_message",
                "xj_ledger",
                "xj_movement",
                "xj_record",
                "xj_record_change",
                "xj_refund",
                "xj_reminder",
                "xj_session",
                "xj_sync_commit",
                "xj_template",
                "xj_vip_member",
                "xj_vip_order",
                "xj_vip_plan",
                "xj_vip_record",
                "xj_vip_refund",
                "xj_wallet",
                "xj_wechat_contact"), database.queryForList(
                "SELECT table_name FROM information_schema.tables WHERE table_schema = DATABASE() ORDER BY table_name",
                String.class));
        assertEquals(0, database.queryForObject("""
                SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE()
                AND (data_type = 'json' OR column_name = 'book')
                """, Integer.class));
    }

    @Test
    void everyTableAndColumnHasAChineseComment() {
        // 读取真实建表结果，避免只在 SQL 文件中写普通行注释，数据库工具里却看不到说明。
        var comments = database.queryForList("""
                SELECT table_name AS item, table_comment AS description
                FROM information_schema.tables WHERE table_schema = DATABASE()
                UNION ALL
                SELECT CONCAT(table_name, '.', column_name), column_comment
                FROM information_schema.columns WHERE table_schema = DATABASE()
                """);
        assertEquals(29 + 189, comments.size());
        for (var row : comments) {
            var comment = (String) row.get("description");
            assertTrue(comment.codePoints().anyMatch(c -> Character.UnicodeScript.of(c) == Character.UnicodeScript.HAN),
                    () -> row.get("item") + " 缺少中文注释");
        }
    }

    @Test
    void monthlyTotalsUseTheLocalDateAndTheAccount() {
        // 同一账本有一笔闰日支出和另一年的收入，另一账户使用相同的分类编号。
        String owner = "00000000-0000-0000-0000-000000000001";
        assertEquals(3200L, database.queryForObject("""
                SELECT SUM(amount_fen) FROM xj_record
                WHERE account_id = ? AND kind = 'out'
                  AND record_date >= '2024-02-01' AND record_date < '2024-03-01'
                """, Long.class, owner));
        assertEquals(2, database.queryForObject(
                "SELECT COUNT(*) FROM xj_record WHERE account_id = ?", Integer.class, owner));
    }

    @Autowired SessionService sessions;
    @Autowired LedgerService ledger;
    @Autowired IncrementalSync sync;
    @Autowired CycleService cycles;
    @Autowired SpaceService spaces;
    @Autowired TrashCleanup cleanup;
    @Autowired TrashMapper trash;
    @Autowired HistoryService history;
    @Autowired ExtraMapper extras;
    @Autowired Membership membership;
    @Autowired ContactMapper contacts;
    @Autowired WeChatClient client;

    private Book withCycle() {
        var rule = new BookExtras.Rule("rent", "房租", "out", "home", "cash", 84000, "",
                "month", "2096-01-31", "2096-01-31", true, false);
        var extra = new BookExtras(List.of(), List.of(rule), List.of(), List.of(), List.of(), 0);
        return new Book(1, "小橘", false, List.of(new Book.Category("home", "居住", "home", "out", true),
                new Book.Category("salary", "工资", "salary", "in", true)),
                List.of(new Book.Wallet("cash", "现金", true, null)), List.of(), Map.of(), extra);
    }

    @Test
    void twoWorkersOnlyPostEachCycleOnceAndDeletingOneDoesNotRecreateIt() {
        String id = sessions.create("cycle-worker").accountId();
        ledger.write(id, new LedgerService.Change(0, "first_upload", withCycle()));
        var today = LocalDate.parse("2096-04-30");
        var worker = CompletableFuture.runAsync(() -> cycles.post(id, today));
        cycles.post(id, today);
        worker.join();
        var snapshot = ledger.read(id);
        assertEquals(2, snapshot.revision());
        var book = snapshot.book();
        assertEquals(List.of("2096-04-30", "2096-03-31", "2096-02-29", "2096-01-31"),
                book.records().stream().map(Book.Entry::date).toList());
        assertEquals("2096-05-31", book.extras().rules().getFirst().next());
        assertEquals("cy_rent_20960229", book.records().get(2).id());
        var patch = sync.pull(id, 1);
        assertEquals(4, patch.upserts().size());
        assertEquals(book.extras(), patch.settings().extras());
        sync.push(id, new IncrementalSync.Request(2, "remove_entry", List.of(), List.of("cy_rent_20960229"), null));
        cycles.post(id, today);
        assertEquals(3, ledger.read(id).book().records().size());
    }

    @Test
    void expiryRetainsReadAccessAndDisablesPremiumWrites() {
        String id = sessions.create("expired-owner").accountId();
        membership.trial(id);
        var extra = spaces.create(id, new SpaceService.Form("家庭", "family"));
        ledger.write(extra.id(), new LedgerService.Change(0, "family_upload", withCycle()));
        String guest = sessions.create("expired-guest").accountId();
        var invitation = spaces.invite(id, extra.id(), extra.generation());
        spaces.accept(guest, new SpaceService.Join(invitation.token(), "家人"));
        database.update("UPDATE xj_vip_member SET expires_at = UTC_TIMESTAMP(3) - INTERVAL 1 SECOND WHERE account_id = ?", id);
        assertThrows(ApiException.class, () -> membership.trial(id));
        assertFalse(spaces.list(guest).stream().filter(s -> s.id().equals(extra.id())).findFirst().orElseThrow().writable());
        assertEquals(extra.id(), spaces.access(guest, extra.id(), false, 0).id());
        assertThrows(ApiException.class, () -> spaces.access(guest, extra.id(), true, 0));
        assertThrows(ApiException.class, () -> spaces.access(id, extra.id(), true, 0));
        assertEquals(id, spaces.access(id, null, true, 0).id());
        cycles.post(extra.id(), LocalDate.parse("2096-03-31"));
        assertEquals(1, ledger.read(extra.id()).revision());
        spaces.remove(guest, extra.id(), guest, extra.generation());
        assertThrows(ApiException.class, () -> spaces.access(guest, extra.id(), false, 0));
        spaces.recycle(id, extra.id(), 0);
        var restored = spaces.restore(id, extra.id(), 0);
        assertFalse(restored.writable());
        assertEquals(1, restored.generation());
        assertEquals(extra.id(), spaces.access(id, extra.id(), false, 1).id());
        assertThrows(ApiException.class, () -> spaces.access(id, extra.id(), true, 1));
    }

    private Book referencedBook(boolean merged, long amount) {
        String cat = merged ? "food" : "lunch", wallet = merged ? "p0" : "pass";
        var categories = new java.util.ArrayList<>(withCycle().categories());
        categories.add(new Book.Category("food", "餐饮", "food", "out", true));
        var wallets = new java.util.ArrayList<>(List.of(new Book.Wallet("p0", "主账户", true, "wxpay"),
                new Book.Wallet("p1", "备用账户", true, "alipay")));
        if (!merged) {
            categories.add(new Book.Category("lunch", "午餐", "food", "out", true));
            wallets.add(new Book.Wallet("pass", "饭卡", true, "voucher"));
        }
        var templates = java.util.stream.IntStream.range(0, 4).mapToObj(n ->
                new BookExtras.Template("t" + n, "午餐", "out", cat, wallet, 500, "")).toList();
        var rules = java.util.stream.IntStream.range(0, 2).mapToObj(n ->
                new BookExtras.Rule("r" + n, "午餐", "out", cat, wallet, 500, "", "month",
                        "2096-02-01", "2096-02-01", false, false)).toList();
        var movement = new BookExtras.Movement("shift", "transfer", "p1", wallet, "2026-01-01", amount, "");
        var extras = new BookExtras(templates, rules, List.of(), List.of(movement), List.of(), 0);
        var record = new Book.Entry("meal", "2026-01-08", "12:05", "out", cat, wallet, 500, "午饭");
        return new Book(1, "小橘", false, categories, wallets, List.of(record),
                Map.of("2026-01", new Book.Budget(20000, Map.of(cat, 15000L))), extras);
    }

    @Test
    void cleaningUpOldReferencesCannotAlterPremiumMovementAmounts() {
        String id = sessions.create("method-remap").accountId();
        membership.trial(id);
        var source = referencedBook(false, 3000);
        ledger.write(id, new LedgerService.Change(0, "initial_refs", source));
        database.update("UPDATE xj_vip_member SET expires_at = UTC_TIMESTAMP(3) - INTERVAL 1 DAY WHERE account_id=?", id);
        var rejected = assertThrows(ApiException.class, () ->
                ledger.write(id, new LedgerService.Change(1, "wrong_amount", referencedBook(true, 3001))));
        assertEquals("VIP_REQUIRED", rejected.code());
        assertEquals(source, ledger.read(id).book());
        var merged = referencedBook(true, 3000);
        ledger.write(id, new LedgerService.Change(1, "merge_refs", merged));
        assertEquals(merged, ledger.read(id).book());
        assertEquals(2, ledger.read(id).revision());
    }

    @Test
    void trashDisablesCyclesAndPurgesOnlyExpiredBooksAndTheirSnapshots() {
        var owner = sessions.create("trash-retention").accountId();
        membership.trial(owner);
        var family = spaces.create(owner, new SpaceService.Form("一起生活", "family")).id();
        var spare = spaces.create(owner, new SpaceService.Form("旅行", "private")).id();
        ledger.write(family, new LedgerService.Change(0, "trash_upload", withCycle()));
        cycles.post(family, LocalDate.parse("2096-01-31"));
        var versions = history.capture(owner, family, 0);
        assertEquals(2, versions.size());
        assertFalse(ledger.read(family).book().records().isEmpty());
        assertTrue(extras.dueBooks("2096-05-01").contains(family));
        assertThrows(ApiException.class, () -> spaces.recycle(owner, versions.getFirst().id(), 0));
        assertThrows(ApiException.class, () -> spaces.recycle(owner, owner, 0));
        spaces.recycle(owner, family, 0);
        spaces.recycle(owner, spare, 0);
        assertEquals(2, spaces.recycled(owner).size());
        assertFalse(extras.dueBooks("2096-05-01").contains(family));
        cycles.post(family, LocalDate.parse("2096-05-01"));
        assertEquals(2, ledger.read(family).revision());
        assertThrows(ApiException.class, () -> history.list(owner, family, 0));
        var before = spaces.recycled(owner).getFirst();
        assertEquals(TimeUnit.DAYS.toMillis(30), before.expiresAt() - before.deletedAt());
        database.update("UPDATE xj_book_space SET deleted_at = UTC_TIMESTAMP(3) - INTERVAL 29 DAY WHERE id = ?", spare);
        database.update("UPDATE xj_book_space SET deleted_at = UTC_TIMESTAMP(3) - INTERVAL 30 DAY WHERE id = ?", family);
        assertEquals(List.of(spare), spaces.recycled(owner).stream().map(SpaceService.Recycled::id).toList());
        assertThrows(ApiException.class, () -> spaces.restore(owner, family, 0));
        assertEquals(0, trash.purge(spare));
        cleanup.purgeExpired();
        cleanup.purgeExpired();
        assertEquals(0, database.queryForObject("SELECT COUNT(*) FROM xj_book_space WHERE id = ? OR source_id = ?",
                Integer.class, family, family));
        for (String id : List.of(family, versions.getFirst().id(), versions.getLast().id())) {
            assertNull(ledger.read(id).book());
            for (String table : List.of("xj_record", "xj_category", "xj_wallet", "xj_sync_commit", "xj_record_change")) {
                assertEquals(0, database.queryForObject("SELECT COUNT(*) FROM " + table + " WHERE account_id = ?",
                        Integer.class, id));
            }
            assertEquals(0, database.queryForObject("SELECT COUNT(*) FROM xj_cycle WHERE book_id = ?", Integer.class, id));
        }
        assertEquals(owner, spaces.access(owner, owner, true, 0).id());
        assertEquals(spare, spaces.restore(owner, spare, 0).id());
        assertTrue(spaces.recycled(owner).isEmpty());
    }

    @Test
    void concurrentFamilyJoinAndDeletionCannotLeaveMembershipOrAnInvitationBehind() throws Exception {
        String owner = sessions.create("trash-owner-race").accountId();
        String guest = sessions.create("trash-guest-race").accountId();
        membership.trial(owner);
        String id = spaces.create(owner, new SpaceService.Form("家用", "family")).id();
        String token = spaces.invite(owner, id, 0).token();
        var start = new java.util.concurrent.CountDownLatch(1);
        var joining = CompletableFuture.runAsync(() -> {
            try {
                assertTrue(start.await(5, TimeUnit.SECONDS));
                spaces.accept(guest, new SpaceService.Join(token, "家人"));
            } catch (ApiException expired) {
                assertEquals("INVALID_INPUT", expired.code());
            } catch (InterruptedException failure) { throw new AssertionError(failure); }
        });
        start.countDown();
        spaces.recycle(owner, id, 0);
        joining.get(10, TimeUnit.SECONDS);
        assertEquals(0, database.queryForObject("SELECT COUNT(*) FROM xj_book_member WHERE book_id = ?", Integer.class, id));
        assertEquals(0, database.queryForObject("SELECT COUNT(*) FROM xj_book_invite WHERE book_id = ?", Integer.class, id));
        var restored = spaces.restore(owner, id, 0);
        assertTrue(spaces.members(owner, id, restored.generation()).isEmpty());
        assertThrows(ApiException.class, () -> spaces.access(guest, id, false, restored.generation()));
        assertThrows(ApiException.class, () -> spaces.accept(guest, new SpaceService.Join(token, "家人")));
    }

    @Test
    void wechatBindingIsOptInAndEncryptedPerAccount() {
        String alice = sessions.create("test-only-private-a").accountId();
        String bob = sessions.create("test-only-private-b").accountId();
        var contact = new WeChatContact(contacts, sessions, client, Base64.getEncoder().encodeToString(new byte[32]));
        assertNull(contacts.encrypted(alice));
        assertThrows(ApiException.class, () -> contact.bind(alice, "private-b"));
        contact.bind(alice, "private-a");
        var first = contacts.encrypted(alice);
        assertEquals("test-only-private-a", contact.openId(alice));
        contact.bind(alice, "private-a");
        assertFalse(java.util.Arrays.equals(first, contacts.encrypted(alice)));
        contacts.store(bob, first);
        assertThrows(ApiException.class, () -> contact.openId(bob));
    }

    @Test
    @EnabledIfEnvironmentVariable(named = "XJ_BROWSER_IT", matches = "true")
    void compiledVipPageWithDefaultConfiguration() throws Exception {
        Path log = Path.of("target", "browser-default.log");
        var test = new ProcessBuilder("node", "src/test/js/preview-live.cjs", String.valueOf(port), "disabled")
                .redirectErrorStream(true).redirectOutput(log.toFile()).start();
        try {
            assertTrue(test.waitFor(40, TimeUnit.SECONDS), "会员页联调超时");
            System.out.println(Files.readString(log));
            assertEquals(0, test.exitValue());
        } finally {
            if (test.isAlive()) test.destroy();
        }
    }

    @Test
    void exerciseNativeClientAndConcurrentWrites() throws Exception {
        // 让实际小程序 JS 通过 HTTP 访问 Spring MVC，数据经 MyBatis 落到真实 MySQL。
        Path log = Path.of("target", "ledger-integration.log");
        var test = new ProcessBuilder("node", "src/test/js/ledger.cjs", String.valueOf(port))
                .redirectErrorStream(true).redirectOutput(log.toFile()).start();
        try {
            assertTrue(test.waitFor(70, TimeUnit.SECONDS), "客户端测试超时");
            System.out.println(Files.readString(log));
            assertEquals(0, test.exitValue(), "客户端联调失败");
        } finally {
            if (test.isAlive()) test.destroy();
        }
        assertTrue(database.queryForObject("SELECT COUNT(*) FROM xj_ledger", Integer.class) >= 2);
    }
}
