package cn.xiaoju.ledger.book;

import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/** 只管理账本基本信息和版本。先锁定具体账本，首次建账和后续写入使用相同的并发规则。 */
@Mapper
public interface LedgerMapper {
    record Head(long revision, String mutationId, int bookVersion, String nickname, boolean hideAmount) {}

    @Select("SELECT id FROM xj_book_space WHERE id = #{accountId} AND deleted_at IS NULL FOR UPDATE")
    String lockAccount(String accountId);

    @Select("""
            SELECT revision, mutation_id, book_version, nickname, hide_amount
            FROM xj_ledger WHERE account_id = #{accountId}
            """)
    Head read(String accountId);

    @Insert("""
            INSERT INTO xj_ledger (account_id, revision, mutation_id, book_version, nickname, hide_amount)
            VALUES (#{accountId}, 1, #{mutationId}, #{book.version}, #{book.name}, #{book.hide})
            """)
    void insert(String accountId, String mutationId, Book book);

    @Update("""
            UPDATE xj_ledger
            SET revision = revision + 1, mutation_id = #{mutationId}, book_version = #{book.version},
                nickname = #{book.name}, hide_amount = #{book.hide}
            WHERE account_id = #{accountId} AND revision = #{expectedRevision}
            """)
    int advance(String accountId, long expectedRevision, String mutationId, Book book);
}
