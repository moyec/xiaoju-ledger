package cn.xiaoju.ledger.book;

import cn.xiaoju.ledger.book.DetailMapper.Ordered;
import org.apache.ibatis.annotations.*;

import java.util.List;

/** 各列表按各自的显示顺序还原。日期始终使用本地年、月、日。 */
@Mapper
public interface ExtraMapper {
    @Select("SELECT goal_fen FROM xj_book_goal WHERE book_id = #{book}")
    Long goal(String book);

    @Insert("""
            INSERT INTO xj_book_goal (book_id, goal_fen) VALUES (#{book}, #{value})
            AS n ON DUPLICATE KEY UPDATE goal_fen = n.goal_fen
            """)
    void putGoal(String book, long value);

    @Delete("DELETE FROM xj_book_goal WHERE book_id = #{book}")
    void removeGoal(String book);

    boolean hasRefunds(String book, List<String> ids);

    @Select("""
            SELECT DISTINCT c.book_id FROM xj_cycle c JOIN xj_book_space b ON b.id = c.book_id
            LEFT JOIN xj_vip_member v ON v.account_id = b.owner_id
            WHERE b.deleted_at IS NULL AND c.auto_post AND NOT c.paused AND c.next_date <= #{today}
            AND (b.kind = 'main' AND c.sort_order = 1 OR
                 b.kind <> 'history' AND v.expires_at > UTC_TIMESTAMP(3))
            ORDER BY c.book_id
            """)
    List<String> dueBooks(String today);

    @Select("""
            SELECT item_id, title, kind, category_id, wallet_id, amount_fen, note
            FROM xj_template WHERE book_id = #{book} ORDER BY sort_order, item_id
            """)
    List<BookExtras.Template> templates(String book);

    void putTemplates(String book, List<Ordered<BookExtras.Template>> rows);
    void removeTemplates(String book, List<String> ids);

    @Select("""
            SELECT item_id, title, kind, category_id, wallet_id, amount_fen, note, frequency, DATE_FORMAT(start_date, '%Y-%m-%d'), DATE_FORMAT(next_date, '%Y-%m-%d'), auto_post, paused
            FROM xj_cycle WHERE book_id = #{book} ORDER BY sort_order, item_id
            """)
    List<BookExtras.Rule> rules(String book);

    void putRules(String book, List<Ordered<BookExtras.Rule>> rows);
    void removeRules(String book, List<String> ids);

    @Select("""
            SELECT wallet_id, asset_type, opening_fen
            FROM xj_asset WHERE book_id = #{book} ORDER BY sort_order, wallet_id
            """)
    List<BookExtras.Asset> assets(String book);

    void putAssets(String book, List<Ordered<BookExtras.Asset>> rows);
    void removeAssets(String book, List<String> ids);

    @Select("""
            SELECT item_id, move_type, source_id, target_id, DATE_FORMAT(move_date, '%Y-%m-%d'), amount_fen, note
            FROM xj_movement WHERE book_id = #{book} ORDER BY sort_order, item_id
            """)
    List<BookExtras.Movement> movements(String book);

    void putMovements(String book, List<Ordered<BookExtras.Movement>> rows);
    void removeMovements(String book, List<String> ids);

    @Select("""
            SELECT item_id, record_id, DATE_FORMAT(refund_date, '%Y-%m-%d'), amount_fen, note
            FROM xj_refund WHERE book_id = #{book} ORDER BY sort_order, item_id
            """)
    List<BookExtras.Refund> refunds(String book);

    void putRefunds(String book, List<Ordered<BookExtras.Refund>> rows);
    void removeRefunds(String book, List<String> ids);
}
