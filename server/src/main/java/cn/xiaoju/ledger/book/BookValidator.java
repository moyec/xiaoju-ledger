package cn.xiaoju.ledger.book;

import cn.xiaoju.ledger.api.ApiException;
import org.springframework.stereotype.Component;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/** 在整本写入前检查跨对象约束，保证下载的数据也能被旧版小程序恢复。 */
@Component
public final class BookValidator {
    private static final long MAX_FEN = 9_999_999_999L;
    private static final Pattern ID = Pattern.compile("[a-zA-Z][a-zA-Z0-9_]{0,47}");
    private static final Pattern MONTH = Pattern.compile("(19|20|21)\\d\\d-(0[1-9]|1[0-2])");
    private static final Pattern TIME = Pattern.compile("([01]\\d|2[0-3]):[0-5]\\d");
    private static final Set<String> RESERVED = Set.of("constructor", "toString", "valueOf",
            "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "toLocaleString");
    private static final Set<String> ICONS = Set.of("food", "shopping", "transit", "coffee",
            "home", "play", "daily", "medical", "book", "trip", "sport", "other", "salary", "wallet");

    // 图标只允许小程序内置编码，旧账本未选择过图标时可省略。
    private static final Set<String> WALLET_ICONS = Set.of("wxpay", "alipay", "debit", "cash", "credit", "purse",
            "envelope", "savings", "bank", "voucher", "scan", "coin");

    public void validate(Book book) {
        check(book != null && book.version() == 1 && label(book.name(), 12), "账本版本或昵称无效");
        check(book.categories() != null && book.wallets() != null &&
                book.records() != null && book.budgets() != null, "账本缺少必要字段");

        Map<String, String> kinds = new HashMap<>();
        Set<String> enabledKinds = new HashSet<>();
        for (var category : book.categories()) {
            check(category != null && validId(category.id()) && label(category.name(), 8)
                    && category.icon() != null && ICONS.contains(category.icon())
                    && ("in".equals(category.kind()) || "out".equals(category.kind())), "分类无效");
            check(kinds.put(category.id(), category.kind()) == null, "分类编号重复");
            if (category.enabled()) enabledKinds.add(category.kind());
        }
        check(enabledKinds.size() == 2, "收支各至少保留一个可用分类");

        Set<String> wallets = new HashSet<>();
        boolean hasWallet = false;
        for (var wallet : book.wallets()) {
            check(wallet != null && validId(wallet.id()) && wallets.add(wallet.id())
                    && label(wallet.name(), 8), "支付方式无效或重复");
            check(wallet.icon() == null || WALLET_ICONS.contains(wallet.icon()), "支付方式图标无效");
            hasWallet |= wallet.enabled();
        }
        check(hasWallet, "请至少保留一种支付方式");

        // 已停用的分类和支付方式仍可被历史账单引用。
        Set<String> entries = new HashSet<>();
        for (var entry : book.records()) {
            check(entry != null && validId(entry.id()) && entries.add(entry.id()), "账单编号无效或重复");
            check(validDate(entry.date()) && entry.time() != null
                    && TIME.matcher(entry.time()).matches(), "账单日期或时间无效");
            check(amount(entry.value()) && entry.kind() != null && entry.kind().equals(kinds.get(entry.cat()))
                    && wallets.contains(entry.method()), "账单金额、分类或支付方式无效");
            check(entry.note() != null && entry.note().length() <= 80, "备注不能超过 80 个字");
        }
        book.budgets().forEach((month, budget) -> validateBudget(month, budget, kinds));
        if (book.extras() != null) ExtraValidator.validate(book, kinds, wallets);
    }

    private void validateBudget(String month, Book.Budget budget, Map<String, String> kinds) {
        check(MONTH.matcher(month).matches() && budget != null && amount(budget.total())
                && budget.parts() != null, "请填写有效的月预算");
        long remaining = budget.total();
        for (var part : budget.parts().entrySet()) {
            check("out".equals(kinds.get(part.getKey())) && part.getValue() != null
                    && amount(part.getValue()), "分类预算无效");
            remaining -= part.getValue();
            check(remaining >= 0, "分类预算合计不能超过月总预算");
        }
    }

    static boolean validDate(String date) {
        if (date == null || date.length() != 10 || !MONTH.matcher(date.substring(0, 7)).matches()) {
            return false;
        }
        try {
            LocalDate.parse(date);
            return true;
        } catch (DateTimeParseException invalid) {
            return false;
        }
    }

    static boolean validId(String id) {
        return id != null && ID.matcher(id).matches() && !RESERVED.contains(id);
    }

    static boolean label(String name, int limit) {
        return name != null && !name.isBlank() && name.length() <= limit;
    }

    static boolean amount(long fen) {
        return fen > 0 && fen <= MAX_FEN;
    }

    static void check(boolean valid, String message) {
        if (!valid) throw ApiException.invalid(message);
    }
}
