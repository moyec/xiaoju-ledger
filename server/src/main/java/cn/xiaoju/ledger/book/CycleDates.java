package cn.xiaoju.ledger.book;

import java.time.LocalDate;
import java.time.YearMonth;
import java.time.temporal.ChronoUnit;

/** 总是以首期为锚点，例如 1 月 31 日经过 2 月后仍于 3 月 31 日记账。 */
final class CycleDates {
    private CycleDates() {}

    static boolean aligned(BookExtras.Rule rule) {
        var start = LocalDate.parse(rule.start());
        var due = LocalDate.parse(rule.next());
        return switch (rule.period()) {
            case "day" -> true;
            case "week" -> due.getDayOfWeek() == start.getDayOfWeek();
            case "month" -> due.equals(start.plusMonths(ChronoUnit.MONTHS.between(
                    YearMonth.from(start), YearMonth.from(due))));
            case "year" -> due.equals(start.plusYears(due.getYear() - start.getYear()));
            default -> false;
        };
    }

    static LocalDate next(BookExtras.Rule rule, LocalDate due) {
        var start = LocalDate.parse(rule.start());
        return switch (rule.period()) {
            case "day" -> due.plusDays(1);
            case "week" -> due.plusWeeks(1);
            case "month" -> start.plusMonths(1 + ChronoUnit.MONTHS.between(YearMonth.from(start), YearMonth.from(due)));
            case "year" -> start.plusYears(1L + due.getYear() - start.getYear());
            default -> throw new IllegalArgumentException("无效周期");
        };
    }

    static String entryId(String ruleId, LocalDate due) {
        return "cy_" + ruleId + "_" + due.toString().replace("-", "");
    }
}
