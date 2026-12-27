package cn.xiaoju.ledger.book;

import cn.xiaoju.ledger.api.ApiException;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.*;

/** 基于账本版本的双向增量同步。写操作与整本提交共用账户锁和版本号。 */
@Service
public class IncrementalSync {
    static final int MAX_ROWS = 500;
    private static final int HISTORY = 256;
    private final LedgerService ledger;
    private final LedgerMapper heads;
    private final LedgerDetails details;
    private final DetailMapper rows;
    private final ChangeMapper changes;
    private final BookValidator validator;
    private final ObjectMapper json;

    public IncrementalSync(LedgerService ledger, LedgerMapper heads, LedgerDetails details,
                           DetailMapper rows, ChangeMapper changes, BookValidator validator, ObjectMapper json) {
        this.ledger = ledger;
        this.heads = heads;
        this.details = details;
        this.rows = rows;
        this.changes = changes;
        this.validator = validator;
        this.json = json;
    }

    public record Settings(String name, @JsonProperty(required = true) boolean hide, List<Book.Category> categories,
                           List<Book.Wallet> wallets, Map<String, Book.Budget> budgets,
                           @JsonInclude(JsonInclude.Include.NON_NULL) BookExtras extras) {
        Book book(List<Book.Entry> records) {
            return new Book(1, name, hide, categories, wallets, records, budgets, extras);
        }
    }
    /** 上行更新用 -1 保持原位置，新增使用最终下标。下行始终给出最终下标。 */
    public record Upsert(Book.Entry entry, @JsonProperty(required = true) int index) {}
    public record Request(@JsonProperty(required = true) long expectedRevision, String mutationId, List<Upsert> upserts,
                          List<String> deletes, @JsonProperty(required = true) Settings settings) {}
    public record Result(long from, long revision, String mutationId, String firstMutationId,
                         boolean reset, List<Upsert> upserts, List<String> deletes, Settings settings) {}

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Result pull(String account, long since) {
        if (since < 0 || since > 9_007_199_254_740_991L) throw ApiException.invalid("同步版本无效");
        var head = heads.read(account);
        long current = head == null ? 0 : head.revision();
        String lastId = head == null ? null : head.mutationId();
        if (current == since) return new Result(since, current, lastId, null, false, List.of(), List.of(), null);
        var reset = new Result(since, current, lastId, null, true, List.of(), List.of(), null);
        if (since == 0 || current < since || current - since > HISTORY) return reset;
        var commits = changes.commits(account, since);
        // 整本覆盖、初次建账、历史已过期均会造成版本不连续，不能将残缺的变更当成完整差量。
        if (commits.size() != current - since) return reset;
        var ids = changes.affected(account, since, MAX_ROWS + 1);
        if (ids.size() > MAX_ROWS) return reset;
        var removed = new LinkedHashSet<>(ids);
        var updates = new ArrayList<Upsert>();
        if (!ids.isEmpty()) {
            for (var row : changes.rows(account, ids, true)) {
                removed.remove(row.id());
                updates.add(new Upsert(row.entry(), Math.toIntExact(row.position())));
            }
        }
        Settings settings = null;
        if (commits.stream().anyMatch(ChangeMapper.Commit::settingsChanged)) {
            settings = new Settings(head.nickname(), head.hideAmount(), rows.categories(account),
                    rows.wallets(account), details.budgets(account), details.extras(account));
        }
        return new Result(since, current, lastId, commits.getFirst().mutationId(), false,
                updates, List.copyOf(removed), settings);
    }

    @Transactional(isolation = Isolation.REPEATABLE_READ)
    public LedgerService.Receipt push(String account, Request request) {
        LedgerService.validateRequest(request.expectedRevision(), request.mutationId());
        var ids = validateIds(request);
        long base = request.expectedRevision();
        String id = request.mutationId();
        String hash = digest(request);
        var head = ledger.lock(account);
        var receipt = changes.receipt(account, id);
        if (receipt != null) {
            // 其他设备已继续提交时，丢失回执的原请求重试也可以确认成功。
            if (receipt.revision() == base + 1 && receipt.payloadHash().equals(hash)) {
                return new LedgerService.Receipt(receipt.revision(), id);
            }
            throw LedgerService.conflict();
        }
        if (head == null || head.revision() != base) throw LedgerService.conflict();

        // 批量装入被修改的行，用于区分编辑、新增和删除，避免静默复活已删除的账单。
        var previous = new HashMap<String, DetailMapper.RecordRow>();
        if (!ids.isEmpty()) {
            for (var row : changes.rows(account, ids, false)) previous.put(row.id(), row);
        }
        int inserts = 0;
        int lastIndex = -1;
        for (var update : request.upserts()) {
            boolean exists = previous.containsKey(update.entry().id());
            require(exists == (update.index() == -1), "账单状态与操作不符");
            if (!exists) {
                require(update.index() > lastIndex, "新增位置须递增");
                lastIndex = update.index();
                inserts++;
            }
        }
        require(previous.keySet().containsAll(request.deletes()), "待删除的账单不存在");

        if (request.settings() == null && lastIndex == inserts - 1
                && (previous.isEmpty() || !details.affectsRefunds(account, List.copyOf(previous.keySet())))) {
            applyRows(account, request, head, previous, inserts);
        } else {
            // 恢复到中间位置或修改分类时，需要重新核对列表顺序与全部历史引用。
            applyWithReferences(account, request, head);
        }
        long revision = base + 1;
        changes.append(account, revision, id, hash, request.settings() != null);
        if (!ids.isEmpty()) changes.track(account, revision, ids);
        if (revision > HISTORY) changes.prune(account, revision - HISTORY);
        return new LedgerService.Receipt(revision, id);
    }

    /** 日常记账只读取相关流水和分类、收付款方式，不扫描整本。 */
    private void applyRows(String account, Request change, LedgerMapper.Head head,
                           Map<String, DetailMapper.RecordRow> previous, int inserts) {
        var subset = new Book(head.bookVersion(), head.nickname(), head.hideAmount(),
                rows.categories(account), rows.wallets(account),
                change.upserts().stream().map(Upsert::entry).toList(), Map.of());
        validator.validate(subset);
        advance(account, change, subset);
        long high = inserts == 0 ? 0 : changes.highestPosition(account);
        var updates = new ArrayList<DetailMapper.Ordered<Book.Entry>>();
        for (var item : change.upserts()) {
            var old = previous.get(item.entry().id());
            long order = old == null ? Math.addExact(high, inserts - item.index()) : old.position();
            updates.add(new DetailMapper.Ordered<>(item.entry(), order));
        }
        if (!updates.isEmpty()) rows.putRecords(account, updates);
        if (!change.deletes().isEmpty()) rows.removeRecords(account, change.deletes());
    }

    private void applyWithReferences(String account, Request change, LedgerMapper.Head head) {
        var before = details.load(account);
        var deleted = new HashSet<>(change.deletes());
        var edits = new HashMap<String, Book.Entry>();
        for (var item : change.upserts()) {
            if (item.index() == -1) edits.put(item.entry().id(), item.entry());
        }
        var entries = new ArrayList<Book.Entry>();
        for (var row : before.records()) {
            if (!deleted.contains(row.id())) entries.add(edits.getOrDefault(row.id(), row.entry()));
        }
        for (var item : change.upserts()) {
            if (item.index() == -1) continue;
            require(item.index() <= entries.size(), "新增位置超出账本范围");
            entries.add(item.index(), item.entry());
        }
        Settings settings = change.settings();
        if (settings == null) {
            settings = new Settings(head.nickname(), head.hideAmount(), before.categories(),
                    before.wallets(), before.budgets(), before.extras());
        }
        var book = settings.book(entries);
        validator.validate(book);
        advance(account, change, book);
        details.save(account, before, book);
    }

    private void advance(String account, Request request, Book book) {
        if (heads.advance(account, request.expectedRevision(), request.mutationId(), book) != 1) {
            throw LedgerService.conflict();
        }
    }

    private List<String> validateIds(Request request) {
        require(request.upserts() != null && request.deletes() != null, "缺少增量列表");
        int size = request.upserts().size() + request.deletes().size();
        require(size <= MAX_ROWS && (size > 0 || request.settings() != null), "增量数量无效");
        var ids = new LinkedHashSet<String>();
        for (var item : request.upserts()) {
            require(item != null && item.entry() != null && item.index() >= -1
                    && BookValidator.validId(item.entry().id()) && ids.add(item.entry().id()), "无效或重复的账单");
        }
        for (String id : request.deletes()) {
            require(BookValidator.validId(id) && ids.add(id), "无效或重复的删除编号");
        }
        return List.copyOf(ids);
    }

    private String digest(Request request) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(json.writeValueAsBytes(request)));
        } catch (NoSuchAlgorithmException unavailable) {
            throw new IllegalStateException(unavailable);
        }
    }

    private static void require(boolean valid, String message) {
        if (!valid) throw ApiException.invalid(message);
    }
}
