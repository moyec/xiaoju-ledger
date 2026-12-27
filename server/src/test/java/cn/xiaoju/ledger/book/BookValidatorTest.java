package cn.xiaoju.ledger.book;

import cn.xiaoju.ledger.api.ApiException;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class BookValidatorTest {
    private final BookValidator validator = new BookValidator();
    private final Book.Entry entry = new Book.Entry(
            "item", "2024-02-29", "23:59", "out", "old", "cash", 101, "🍊");
    private final Book.Budget budget = new Book.Budget(1000, Map.of("old", 1000L));

    private Book book(List<Book.Entry> entries, Book.Budget monthly) {
        return new Book(1, "小橘", false, List.of(
                new Book.Category("old", "旧分类", "shopping", "out", false),
                new Book.Category("food", "餐饮", "food", "out", true),
                new Book.Category("salary", "工资", "salary", "in", true)),
                List.of(new Book.Wallet("cash", "现金", true, null)),
                entries, Map.of("2024-02", monthly));
    }

    @Test
    void acceptsLeapDayAndArchivedCategories() {
        assertDoesNotThrow(() -> validator.validate(book(List.of(entry), budget)));
    }

    @Test
    void rejectsInvalidEntriesAndDuplicates() {
        var invalidDate = new Book.Entry("a", "2025-02-29", "11:30", "out", "food", "cash", 10, "");
        var wrongKind = new Book.Entry("a", "2025-02-28", "11:30", "out", "salary", "cash", 10, "");
        for (var items : List.of(List.of(entry, entry), List.of(invalidDate), List.of(wrongKind))) {
            assertThrows(ApiException.class, () -> validator.validate(book(items, budget)));
        }
    }

    @Test
    void rejectsOverspendingAndIncomeCategoriesInBudget() {
        for (var parts : List.of(Map.of("food", 21L, "old", 80L), Map.of("salary", 1L))) {
            assertThrows(ApiException.class,
                    () -> validator.validate(book(List.of(entry), new Book.Budget(100, parts))));
        }
    }
}
