package cn.xiaoju.ledger.space;

import org.apache.ibatis.annotations.*;

import java.time.LocalDateTime;
import java.util.List;

/** 回收站只包含附加账本。所有期限均以同一数据库的 UTC 时钟为准。 */
@Mapper
public interface TrashMapper {
    int DAYS = 30;
    String CUTOFF = "DATE_SUB(UTC_TIMESTAMP(3), INTERVAL " + DAYS + " DAY)";
    String EXTRA = "kind IN ('private', 'family')";

    record Deleted(String id, String title, String kind, long generation, LocalDateTime deletedAt) {}

    @Select("SELECT id, title, kind, generation, deleted_at FROM xj_book_space " +
            "WHERE owner_id = #{owner} AND " + EXTRA + " AND deleted_at > " + CUTOFF +
            " ORDER BY deleted_at DESC, id")
    List<Deleted> list(String owner);

    // 条件更新取得与账本写入、邀请加入相同的行锁，旧界面的删除请求不能再次删除已恢复的账本。
    @Update("UPDATE xj_book_space SET deleted_at = UTC_TIMESTAMP(3) " +
            "WHERE id = #{id} AND owner_id = #{owner} AND generation = #{generation} " +
            "AND " + EXTRA + " AND deleted_at IS NULL")
    int recycle(String owner, String id, long generation);

    @Update("UPDATE xj_book_space SET deleted_at = NULL, generation = generation + 1 " +
            "WHERE id = #{id} AND owner_id = #{owner} AND generation = #{generation} " +
            "AND " + EXTRA + " AND deleted_at > " + CUTOFF)
    int restore(String owner, String id, long generation);

    @Select("SELECT id FROM xj_book_space WHERE " + EXTRA + " AND deleted_at <= " + CUTOFF +
            " ORDER BY deleted_at, id LIMIT 50")
    List<String> expired();

    @Delete("DELETE FROM xj_book_space WHERE id = #{id} AND " + EXTRA + " AND deleted_at <= " + CUTOFF)
    int purge(String id);

    // 历史快照有自己的账本 ID，source_id 不是外键，需在同一事务内单独清理。
    @Delete("DELETE FROM xj_book_space WHERE kind = 'history' AND source_id = #{id}")
    void purgeHistory(String id);
}
