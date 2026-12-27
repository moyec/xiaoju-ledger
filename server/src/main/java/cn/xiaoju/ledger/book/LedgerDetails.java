package cn.xiaoju.ledger.book;

import cn.xiaoju.ledger.api.ApiException;
import cn.xiaoju.ledger.book.DetailMapper.Month;
import cn.xiaoju.ledger.book.DetailMapper.Ordered;
import cn.xiaoju.ledger.book.DetailMapper.Part;
import cn.xiaoju.ledger.book.DetailMapper.RecordRow;
import org.springframework.stereotype.Repository;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.BiConsumer;
import java.util.function.Function;

/** 将客户端的列表和预算字典映射到明细表。所有操作参与 LedgerService 的同一个事务。 */
@Repository
public class LedgerDetails {
    private static final int BATCH_SIZE = 200;
    private static final Set<String> DEFAULT_WALLETS = Set.of("p0", "p1", "p2", "p3");
    private final DetailMapper mapper;
    private final ExtraMapper extras;
    private final ExtraPolicy policy;

    public LedgerDetails(DetailMapper mapper, ExtraMapper extras, ExtraPolicy policy) {
        this.extras = extras;
        this.policy = policy;
        this.mapper = mapper;
    }

    record State(List<Book.Category> categories, List<Book.Wallet> wallets,
                 List<RecordRow> records, Map<String, Book.Budget> budgets, BookExtras extras) {
        static State empty() {
            return new State(List.of(), List.of(), List.of(), Map.of(), null);
        }

        Book toBook(LedgerMapper.Head head) {
            return new Book(head.bookVersion(), head.nickname(), head.hideAmount(), categories, wallets,
                    records.stream().map(RecordRow::entry).toList(), budgets, extras);
        }
    }

    Map<String, Book.Budget> budgets(String account) {
        var budgets = new LinkedHashMap<String, Book.Budget>();
        for (Month month : mapper.months(account)) {
            budgets.put(month.month(), new Book.Budget(month.total(), new LinkedHashMap<>()));
        }
        for (Part part : mapper.parts(account)) {
            budgets.get(part.month()).parts().put(part.category(), part.amount());
        }
        return budgets;
    }

    State load(String account) {
        return new State(mapper.categories(account), mapper.wallets(account), mapper.records(account), budgets(account), extras(account));
    }

    void save(String account, State before, Book book) {
        // 先添加新引用目标，再更新流水和预算，最后移除不再使用的分类和支付方式。
        var categories = compare(before.categories(), book.categories(), Book.Category::id);
        var wallets = compare(before.wallets(), book.wallets(), Book.Wallet::id);
        // 按原始编号保护已存在的内置项。改名、停用和排序都不会改变保护状态。
        if (wallets.removed().stream().anyMatch(DEFAULT_WALLETS::contains)) {
            throw ApiException.invalid("默认支付方式不能删除，可以停用");
        }
        policy.check(account, before.extras(), book.extras(), categories.removed(), wallets.removed());
        batches(account, categories.changed(), mapper::putCategories);
        batches(account, wallets.changed(), mapper::putWallets);
        saveRecords(account, before.records(), book.records());
        saveBudgets(account, before.budgets(), book.budgets());
        saveExtras(account, before.extras(), book.extras());
        batches(account, categories.removed(), mapper::removeCategories);
        batches(account, wallets.removed(), mapper::removeWallets);
    }

    BookExtras extras(String book) {
        Long goal = extras.goal(book);
        return goal == null ? null : new BookExtras(extras.templates(book), extras.rules(book),
                extras.assets(book), extras.movements(book), extras.refunds(book), goal);
    }

    boolean affectsRefunds(String book, List<String> ids) {
        return !ids.isEmpty() && extras.hasRefunds(book, ids);
    }

    private void saveExtras(String book, BookExtras previous, BookExtras current) {
        if (java.util.Objects.equals(previous, current)) return;
        if (current == null) extras.removeGoal(book);
        else if (previous == null || previous.goal() != current.goal()) extras.putGoal(book, current.goal());
        var old = BookExtras.orEmpty(previous);
        var next = BookExtras.orEmpty(current);
        var templates = compare(old.templates(), next.templates(), BookExtras.Template::id);
        batches(book, templates.changed(), extras::putTemplates);
        batches(book, templates.removed(), extras::removeTemplates);
        var rules = compare(old.rules(), next.rules(), BookExtras.Rule::id);
        batches(book, rules.changed(), extras::putRules);
        batches(book, rules.removed(), extras::removeRules);
        var assets = compare(old.assets(), next.assets(), BookExtras.Asset::id);
        batches(book, assets.changed(), extras::putAssets);
        batches(book, assets.removed(), extras::removeAssets);
        var movements = compare(old.movements(), next.movements(), BookExtras.Movement::id);
        batches(book, movements.changed(), extras::putMovements);
        batches(book, movements.removed(), extras::removeMovements);
        var refunds = compare(old.refunds(), next.refunds(), BookExtras.Refund::id);
        batches(book, refunds.changed(), extras::putRefunds);
        batches(book, refunds.removed(), extras::removeRefunds);
    }

    private record Changes<T>(List<Ordered<T>> changed, List<String> removed) {}

    /** 分类和支付方式按客户端数组顺序展示。按编号比较，停用和改名都保留原编号。 */
    private static <T> Changes<T> compare(List<T> before, List<T> after, Function<T, String> id) {
        var old = new HashMap<String, Ordered<T>>();
        for (int i = 0; i < before.size(); i++) {
            T item = before.get(i);
            old.put(id.apply(item), new Ordered<>(item, i + 1L));
        }
        var changed = new ArrayList<Ordered<T>>();
        for (int i = 0; i < after.size(); i++) {
            T item = after.get(i);
            var row = new Ordered<>(item, i + 1L);
            if (!row.equals(old.remove(id.apply(item)))) changed.add(row);
        }
        return new Changes<>(changed, List.copyOf(old.keySet()));
    }

    private void saveRecords(String account, List<RecordRow> before, List<Book.Entry> after) {
        var old = new HashMap<String, RecordRow>();
        for (RecordRow row : before) old.put(row.id(), row);

        // 小程序通常在列表头部新增。由尾到头分配递增顺序值，允许删除留下空位。
        // 新增一笔、删除一笔或只改备注时，其他账单的顺序值保持不变。
        long position = 0;
        var changed = new ArrayList<Ordered<Book.Entry>>();
        for (Book.Entry entry : after.reversed()) {
            RecordRow row = old.remove(entry.id());
            position = Math.max(Math.incrementExact(position), row == null ? 0 : row.position());
            if (row == null || row.position() != position || !row.entry().equals(entry)) {
                changed.add(new Ordered<>(entry, position));
            }
        }
        batches(account, changed, mapper::putRecords);
        batches(account, List.copyOf(old.keySet()), mapper::removeRecords);
    }

    private void saveBudgets(String account, Map<String, Book.Budget> before, Map<String, Book.Budget> after) {
        // 预算按月替换。移除一个月时，由外键一并移除当月的分类额度。
        var removed = before.keySet().stream().filter(m -> !before.get(m).equals(after.get(m))).toList();
        batches(account, removed, mapper::removeMonths);
        var months = new ArrayList<Month>();
        var parts = new ArrayList<Part>();
        after.forEach((month, budget) -> {
            if (budget.equals(before.get(month))) return;
            months.add(new Month(month, budget.total()));
            budget.parts().forEach((category, value) -> parts.add(new Part(month, category, value)));
        });
        batches(account, months, mapper::insertMonths);
        batches(account, parts, mapper::insertParts);
    }

    private static <T> void batches(String account, List<T> rows, BiConsumer<String, List<T>> write) {
        for (int i = 0; i < rows.size(); i += BATCH_SIZE) {
            write.accept(account, rows.subList(i, Math.min(rows.size(), i + BATCH_SIZE)));
        }
    }
}
