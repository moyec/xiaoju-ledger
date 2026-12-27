package cn.xiaoju.ledger.book;

import com.fasterxml.jackson.annotation.JsonProperty;

import java.util.List;

/** 同步协议中的扩展设置。对应六张明细表，不在数据库保存整本 JSON。 */
public record BookExtras(List<Template> templates, List<Rule> rules, List<Asset> assets,
                         List<Movement> movements, List<Refund> refunds, @JsonProperty(required = true) long goal) {
    public record Template(String id, String title, String kind, String cat, String method,
                           long value, String note) {}

    public record Rule(String id, String title, String kind, String cat, String method, long value, String note,
                       String period, String start, String next, @JsonProperty(required = true) boolean auto,
                       @JsonProperty(required = true) boolean paused) {
        Rule advance(String date) {
            return new Rule(id, title, kind, cat, method, value, note, period, start, date, auto, paused);
        }
    }

    public record Asset(String id, String type, @JsonProperty(required = true) long initial) {}
    public record Movement(String id, String type, String src, String dest, String date, long value, String note) {}
    public record Refund(String id, String record, String date, long value, String note) {}

    public static BookExtras empty() {
        return new BookExtras(List.of(), List.of(), List.of(), List.of(), List.of(), 0);
    }

    public static BookExtras orEmpty(BookExtras extras) {
        return extras == null ? empty() : extras;
    }
}
