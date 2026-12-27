package cn.xiaoju.ledger.report;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Select;

import java.time.LocalDate;
import java.util.List;

@Mapper
public interface ReportMapper {
    record Totals(String id, String title, long income, long expense, int count) {}

    /** 只统计当前可访问的正式账本。退款冲减原支出，转账、还款、调账均不参与。 */
    @Select("""
            SELECT b.id, b.title,
                   COALESCE(SUM(CASE WHEN r.kind = 'in' THEN r.amount_fen ELSE 0 END), 0) AS income,
                   COALESCE(SUM(CASE WHEN r.kind = 'out' THEN r.amount_fen -
                       COALESCE((SELECT SUM(f.amount_fen) FROM xj_refund f
                                 WHERE f.book_id = b.id AND f.record_id = r.record_id), 0)
                       ELSE 0 END), 0) AS expense,
                   COUNT(r.record_id) AS record_count
            FROM xj_book_space b LEFT JOIN xj_record r ON b.id = r.account_id
                AND r.record_date >= #{start} AND r.record_date < #{until}
            WHERE b.deleted_at IS NULL AND b.kind <> 'history' AND (b.owner_id = #{account}
                OR EXISTS (SELECT 1 FROM xj_book_member m WHERE m.book_id = b.id AND m.account_id = #{account}))
            GROUP BY b.id, b.title ORDER BY expense DESC, b.title, b.id
            """)
    List<Totals> compare(String account, LocalDate start, LocalDate until);
}
