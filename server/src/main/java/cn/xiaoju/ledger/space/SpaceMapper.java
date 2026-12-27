package cn.xiaoju.ledger.space;

import org.apache.ibatis.annotations.*;

import java.time.LocalDateTime;
import java.util.List;

@Mapper
public interface SpaceMapper {
    record Space(String id, String ownerId, String title, String kind, String sourceId, Long sourceRev,
                 LocalDateTime createdAt, long generation) {}
    record Participant(String accountId, String alias) {}
    String COLUMNS = "id, owner_id, title, kind, source_id, source_rev, created_at, generation";

    @Select("SELECT " + COLUMNS + " FROM xj_book_space WHERE id = #{id} AND deleted_at IS NULL")
    Space byId(String id);

    @Select("SELECT " + COLUMNS + " FROM xj_book_space WHERE id = #{id} AND deleted_at IS NULL FOR UPDATE")
    Space lock(String id);

    @Select("SELECT " + COLUMNS + """
             FROM xj_book_space b WHERE b.deleted_at IS NULL AND b.kind <> 'history' AND
                (b.owner_id = #{account} OR EXISTS (SELECT 1 FROM xj_book_member m
                 WHERE m.account_id = #{account} AND m.book_id = b.id))
             ORDER BY (b.kind = 'main') DESC, b.created_at, b.id
            """)
    List<Space> list(String account);

    @Insert("""
            INSERT INTO xj_book_space (id, owner_id, title, kind, source_id, source_rev)
            VALUES (#{id}, #{owner}, #{title}, #{kind}, #{source}, #{revision})
            """)
    void create(String id, String owner, String title, String kind, String source, Long revision);

    @Update("UPDATE xj_book_space SET title = #{title} WHERE id = #{id}")
    void rename(String id, String title);

    @Select("SELECT " + COLUMNS + """
             FROM xj_book_space WHERE source_id = #{id} AND kind = 'history'
             ORDER BY source_rev DESC, created_at DESC
            """)
    List<Space> history(String id);

    @Delete("DELETE FROM xj_book_space WHERE id = #{id} AND deleted_at IS NULL AND source_id = #{source} AND kind = 'history'")
    void prune(String source, String id);

    @Select("SELECT account_id, alias FROM xj_book_member WHERE book_id = #{book} ORDER BY joined_at, account_id")
    List<Participant> members(String book);

    @Select("SELECT EXISTS(SELECT 1 FROM xj_book_member WHERE book_id = #{book} AND account_id = #{account})")
    boolean joined(String book, String account);

    @Delete("DELETE FROM xj_book_member WHERE book_id = #{book}")
    void disband(String book);

    @Delete("DELETE FROM xj_book_member WHERE book_id = #{book} AND account_id = #{account}")
    int remove(String book, String account);

    @Insert("INSERT INTO xj_book_member (book_id, account_id, alias) VALUES (#{book}, #{account}, #{alias})")
    void join(String book, String account, String alias);

    @Delete("DELETE FROM xj_book_invite WHERE book_id = #{book}")
    void cancel(String book);

    @Insert("""
            INSERT INTO xj_book_invite (token_hash, book_id, expires_at)
            VALUES (#{hash}, #{book}, CURRENT_TIMESTAMP(3) + INTERVAL 1 DAY)
            """)
    void invite(String book, String hash);

    @Select("SELECT book_id FROM xj_book_invite WHERE token_hash = #{hash} AND expires_at > CURRENT_TIMESTAMP(3)")
    String invited(String hash);

    @Delete("""
            DELETE FROM xj_book_invite WHERE book_id = #{book} AND token_hash = #{hash}
            AND expires_at > CURRENT_TIMESTAMP(3)
            """)
    int consume(String book, String hash);
}
