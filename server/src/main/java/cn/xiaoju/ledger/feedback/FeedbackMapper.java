package cn.xiaoju.ledger.feedback;

import org.apache.ibatis.annotations.*;

import java.time.LocalDateTime;
import java.util.List;

@Mapper
public interface FeedbackMapper {
    // Row 和 Message 仅限服务层使用，微信端的响应不含其他用户的标识。
    record Row(long id, String accountId, String category, String content, LocalDateTime createdAt,
               String reply, LocalDateTime repliedAt, String state, Long lastMessageId, int messageCount,
               long readMessageId, String lastContent, LocalDateTime lastAt, String speaker, LocalDateTime resolvedAt) {}
    record Message(long id, String speaker, String content, LocalDateTime createdAt) {}

    String SELECT = """
            SELECT f.id,f.account_id,f.category,f.content,f.created_at,f.reply,f.replied_at,f.state,
                   f.last_message_id,f.message_count,f.read_message_id,m.content AS last_content,
                   m.created_at AS last_at,m.speaker,f.resolved_at
            FROM xj_feedback f LEFT JOIN xj_feedback_message m ON m.id=f.last_message_id
            """;

    record Summary(long total, boolean unread) {}

    @Select("""
            SELECT COUNT(*) AS total, COALESCE(MAX(m.speaker='STAFF' AND f.last_message_id>f.read_message_id),0) AS unread
              FROM xj_feedback f JOIN xj_feedback_message m ON m.id=f.last_message_id WHERE f.account_id=#{account}
            """)
    Summary summary(String account);

    @Select("SELECT feedback_enabled FROM xj_app_setting WHERE id=1")
    boolean accepting();

    @Insert("""
            INSERT INTO xj_feedback (account_id, request_id, category, content, created_at)
            VALUES (#{account}, #{request}, #{category}, #{content}, UTC_TIMESTAMP(3))
            ON DUPLICATE KEY UPDATE id = id
            """)
    void submit(String account, String request, String category, String content);

    @Select(SELECT + " WHERE f.account_id=#{account} AND f.request_id=#{request} FOR UPDATE")
    Row submitted(String account, String request);

    @Select(SELECT + " WHERE f.account_id=#{account} AND f.id<#{before} ORDER BY f.id DESC LIMIT #{limit}")
    List<Row> mine(String account, long before, int limit);

    @Select(SELECT + " WHERE f.account_id=#{account} AND f.last_message_id<#{before} ORDER BY f.last_message_id DESC LIMIT #{limit}")
    List<Row> recent(String account, long before, int limit);

    @Select(SELECT + " WHERE f.id=#{id}")
    Row byId(long id);

    @Select(SELECT + " WHERE f.id=#{id} FOR UPDATE")
    Row lock(long id);

    @Select("""
            SELECT id,speaker,content,created_at FROM xj_feedback_message
            WHERE feedback_id=#{id} AND id < #{before} ORDER BY id DESC LIMIT #{limit}
            """)
    List<Message> messages(long id, long before, int limit);

    @Select("""
            SELECT id,speaker,content,created_at FROM xj_feedback_message
            WHERE feedback_id=#{id} AND author=#{author} AND request_id=#{request}
            """)
    Message sent(long id, String author, String request);

    @Insert("""
            INSERT INTO xj_feedback_message(feedback_id,speaker,author,request_id,content)
            VALUES(#{id},'USER',#{author},#{request},#{content})
            """)
    void append(long id, String author, String request, String content);

    @Update("""
            UPDATE xj_feedback SET state='PENDING', last_message_id=#{message.id},
                message_count=message_count+1, resolved_at=NULL
            WHERE id=#{id}
            """)
    void advance(long id, Message message);

    @Update("""
            UPDATE xj_feedback f SET read_message_id=GREATEST(read_message_id,#{message})
            WHERE f.id=#{id} AND f.account_id=#{account}
            AND EXISTS(SELECT 1 FROM xj_feedback_message m WHERE m.feedback_id=f.id AND m.id=#{message})
            """)
    int read(long id, String account, long message);
}
