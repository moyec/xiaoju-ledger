package cn.xiaoju.ledger.book;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;

import java.util.List;
import java.util.Map;

/** 金额均用整数分，日期保留本地日历。未启用扩展功能时省略 extras。 */
public record Book(int version, String name, @JsonProperty(required = true) boolean hide,
                   List<Category> categories, List<Wallet> wallets,
                   List<Entry> records, Map<String, Budget> budgets,
                   @JsonInclude(JsonInclude.Include.NON_NULL) BookExtras extras) {
    public Book(int version, String name, boolean hide, List<Category> categories, List<Wallet> wallets,
                List<Entry> records, Map<String, Budget> budgets) {
        this(version, name, hide, categories, wallets, records, budgets, null);
    }

    public record Category(String id, String name, String icon, String kind,
                           @JsonProperty(required = true) boolean enabled) {}
    public record Wallet(String id, String name, @JsonProperty(required = true) boolean enabled,
                         @JsonInclude(JsonInclude.Include.NON_NULL) String icon) {}
    public record Entry(String id, String date, String time, String kind, String cat,
                        String method, long value, String note) {}
    public record Budget(long total, Map<String, Long> parts) {}
}
