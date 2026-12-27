package cn.xiaoju.ledger.book;

import java.time.LocalDate;
import java.util.*;
import java.util.function.Function;

import static cn.xiaoju.ledger.book.BookValidator.*;

/** 校验跨表引用和金额，已停用的分类仍可用于还原历史。 */
final class ExtraValidator {
    private ExtraValidator() {}

    static void validate(Book book, Map<String, String> kinds, Set<String> wallets) {
        BookExtras x = book.extras();
        check(x.goal() == 0 || amount(x.goal()), "储蓄目标超出范围");
        unique(x.templates(), BookExtras.Template::id);
        unique(x.rules(), BookExtras.Rule::id);
        unique(x.assets(), BookExtras.Asset::id);
        unique(x.movements(), BookExtras.Movement::id);
        unique(x.refunds(), BookExtras.Refund::id);

        for (var t : x.templates()) {
            template(t.title(), t.kind(), t.cat(), t.method(), t.value(), t.note(), kinds, wallets);
        }
        for (var r : x.rules()) {
            template(r.title(), r.kind(), r.cat(), r.method(), r.value(), r.note(), kinds, wallets);
            check(r.id().length() <= 35 && r.period() != null && Set.of("day", "week", "month", "year").contains(r.period())
                    && validDate(r.start()) && validDate(r.next()) && r.start().compareTo(r.next()) <= 0
                    && CycleDates.aligned(r), "周期日期无效");
        }
        var credits = new HashSet<String>();
        for (var a : x.assets()) {
            check(wallets.contains(a.id()) && a.type() != null && Set.of("cash", "bank", "credit", "other").contains(a.type())
                    && a.initial() >= -9_999_999_999L && a.initial() <= 9_999_999_999L, "资产账户无效");
            if ("credit".equals(a.type())) credits.add(a.id());
        }
        for (var m : x.movements()) {
            check(validDate(m.date()) && note(m.note()) && wallets.contains(m.dest()), "账户流水无效");
            if ("adjust".equals(m.type())) {
                check("".equals(m.src()) && amount(Math.abs(m.value())), "调账金额无效");
            } else {
                check(("transfer".equals(m.type()) || "repay".equals(m.type()) && credits.contains(m.dest()))
                        && amount(m.value()) && wallets.contains(m.src()) && !m.src().equals(m.dest()), "转账账户或金额无效");
            }
        }
        if (x.refunds().isEmpty()) return;
        var records = new HashMap<String, Book.Entry>();
        for (var row : book.records()) records.put(row.id(), row);
        var refunded = new HashMap<String, Long>();
        for (var refund : x.refunds()) {
            var row = records.get(refund.record());
            check(row != null && "out".equals(row.kind()) && amount(refund.value()) && note(refund.note())
                    && validDate(refund.date()) && refund.date().compareTo(row.date()) >= 0,
                    "退款须关联原支出，且不能早于支出日期");
            long total = refunded.merge(row.id(), refund.value(), Long::sum);
            check(total <= row.value(), "累计退款不能超过原支出");
        }
    }

    static boolean note(String note) {
        return note != null && note.length() <= 80;
    }

    private static void template(String title, String kind, String cat, String method, long value, String note,
                                 Map<String, String> kinds, Set<String> wallets) {
        check(label(title, 16) && amount(value) && kind != null && kind.equals(kinds.get(cat))
                && wallets.contains(method) && note(note), "请核对名称、分类、支付方式和金额");
    }

    private static <T> void unique(List<T> rows, Function<T, String> key) {
        check(rows != null, "缺少扩展列表");
        var ids = new HashSet<String>();
        for (T row : rows) {
            check(row != null && validId(key.apply(row)) && ids.add(key.apply(row)), "扩展编号无效或重复");
        }
    }
}
