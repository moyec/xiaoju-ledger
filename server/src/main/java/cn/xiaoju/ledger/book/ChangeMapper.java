package cn.xiaoju.ledger.book;

import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Select;

import java.util.List;

/** 只跟踪变动编号和回执。账单正文仍只存在 xj_record，删除后保留编号供离线设备识别。 */
@Mapper
public interface ChangeMapper {
    record Commit(long revision, String mutationId, String payloadHash, boolean settingsChanged) {}

    @Select("""
            SELECT revision, mutation_id, payload_hash, settings_changed
            FROM xj_sync_commit WHERE account_id = #{accountId} AND mutation_id = #{mutationId}
            """)
    Commit receipt(String accountId, String mutationId);

    @Select("""
            SELECT revision, mutation_id, payload_hash, settings_changed
            FROM xj_sync_commit WHERE account_id = #{accountId} AND revision > #{since}
            ORDER BY revision
            """)
    List<Commit> commits(String accountId, long since);

    @Insert("""
            INSERT INTO xj_sync_commit (account_id, revision, mutation_id, payload_hash, settings_changed)
            VALUES (#{accountId}, #{revision}, #{mutationId}, #{hash}, #{settingsChanged})
            """)
    void append(String accountId, long revision, String mutationId, String hash, boolean settingsChanged);

    @Insert("""
            <script>
            INSERT INTO xj_record_change (account_id, record_id, revision) VALUES
            <foreach collection="ids" item="id" separator=",">
                (#{accountId}, #{id}, #{revision})
            </foreach>
            AS incoming ON DUPLICATE KEY UPDATE revision = incoming.revision
            </script>
            """)
    void track(String accountId, long revision, List<String> ids);

    @Delete("DELETE FROM xj_sync_commit WHERE account_id = #{accountId} AND revision <= #{through}")
    void prune(String accountId, long through);

    @Select("""
            SELECT record_id FROM xj_record_change
            WHERE account_id = #{accountId} AND revision > #{since} LIMIT #{limit}
            """)
    List<String> affected(String accountId, long since, int limit);

    @Select("SELECT COALESCE(MAX(sort_order), 0) FROM xj_record WHERE account_id = #{accountId}")
    long highestPosition(String accountId);

    List<DetailMapper.RecordRow> rows(String accountId, List<String> ids, boolean listIndex);
}
