package cn.xiaoju.ledger.reminder;

import org.apache.ibatis.annotations.*;

import java.time.LocalDateTime;
import java.util.List;

@Mapper
public interface ReminderMapper {
    record Row(String accountId, String timeText, LocalDateTime dueAt, String state, String receiptId) {}

    String SELECT = "SELECT account_id, time_text, due_at, state, receipt_id FROM xj_reminder ";

    @Select(SELECT + "WHERE account_id = #{id}")
    Row find(String id);

    @Insert("""
            INSERT INTO xj_reminder (account_id, time_text, due_at, state, receipt_id)
            VALUES (#{accountId}, #{timeText}, #{dueAt}, 'WAITING', #{receiptId}) AS n
            ON DUPLICATE KEY UPDATE time_text = n.time_text, due_at = n.due_at, state = 'WAITING', receipt_id = n.receipt_id
            """)
    void set(Row row);

    @Delete("DELETE FROM xj_reminder WHERE account_id = #{id} AND state <> 'SENDING'")
    int cancel(String id);

    @Select(SELECT + "WHERE state = 'WAITING' AND due_at <= #{utc} ORDER BY due_at LIMIT 50")
    List<Row> due(LocalDateTime utc);

    @Update("""
            UPDATE xj_reminder SET state = #{state}
            WHERE account_id = #{row.accountId} AND receipt_id = #{row.receiptId} AND state = #{expected}
            """)
    int transition(Row row, String expected, String state);

    @Update("UPDATE xj_reminder SET state = 'FAILED' WHERE state = 'SENDING' AND due_at < #{limit}")
    void expired(LocalDateTime limit);
}
