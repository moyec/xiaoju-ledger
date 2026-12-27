package cn.xiaoju.ledger.book;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Select;

import java.util.List;

/** 所有查询和批量写入都限定账户。批量语句见同路径下的 DetailMapper.xml。 */
@Mapper
public interface DetailMapper {
    record Ordered<T>(T item, long position) {}
    record RecordRow(String id, String date, String time, String kind, String cat, String method,
                     long value, String note, long position) {
        Book.Entry entry() {
            return new Book.Entry(id, date, time, kind, cat, method, value, note);
        }
    }
    record Month(String month, long total) {}
    record Part(String month, String category, long amount) {}

    @Select("""
            SELECT category_id, name, icon, kind, enabled FROM xj_category
            WHERE account_id = #{accountId} ORDER BY sort_order, category_id
            """)
    List<Book.Category> categories(String accountId);

    @Select("""
            SELECT wallet_id, name, enabled, icon FROM xj_wallet
            WHERE account_id = #{accountId} ORDER BY sort_order, wallet_id
            """)
    List<Book.Wallet> wallets(String accountId);

    // 日期和时间属于用户当地日历。以固定格式返回，避免驱动时区或秒数改变原值。
    @Select("""
            SELECT record_id, DATE_FORMAT(record_date, '%Y-%m-%d') AS local_date,
                   TIME_FORMAT(record_time, '%H:%i') AS local_time, kind, category_id, wallet_id,
                   amount_fen, note, sort_order
            FROM xj_record WHERE account_id = #{accountId} ORDER BY sort_order DESC, record_id
            """)
    List<RecordRow> records(String accountId);

    @Select("""
            SELECT budget_month, total_fen FROM xj_budget
            WHERE account_id = #{accountId} ORDER BY budget_month
            """)
    List<Month> months(String accountId);

    @Select("""
            SELECT budget_month, category_id, amount_fen FROM xj_budget_part
            WHERE account_id = #{accountId} ORDER BY budget_month, category_id
            """)
    List<Part> parts(String accountId);

    void putCategories(String accountId, List<Ordered<Book.Category>> rows);
    void putWallets(String accountId, List<Ordered<Book.Wallet>> rows);
    void putRecords(String accountId, List<Ordered<Book.Entry>> rows);
    void insertMonths(String accountId, List<Month> rows);
    void insertParts(String accountId, List<Part> rows);

    void removeCategories(String accountId, List<String> ids);
    void removeWallets(String accountId, List<String> ids);
    void removeRecords(String accountId, List<String> ids);
    void removeMonths(String accountId, List<String> ids);
}
