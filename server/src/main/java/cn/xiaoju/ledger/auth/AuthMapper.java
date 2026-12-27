package cn.xiaoju.ledger.auth;

import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Select;

@Mapper
public interface AuthMapper {
    // 两台设备首次同时登录时，identity_hash 的唯一索引保证只创建一个账户。
    @Insert("""
            INSERT INTO xj_account (id, identity_hash) VALUES (#{id}, #{identityHash})
            ON DUPLICATE KEY UPDATE id = id
            """)
    void ensureAccount(String id, String identityHash);

    @Insert("""
            INSERT INTO xj_book_space (id, owner_id, title, kind)
            VALUES (#{id}, #{id}, '日常账本', 'main') ON DUPLICATE KEY UPDATE id = id
            """)
    void ensureMainBook(String id);

    @Select("SELECT id FROM xj_account WHERE identity_hash = #{identityHash}")
    String findAccount(String identityHash);

    @Insert("""
            INSERT INTO xj_session (token_hash, account_id, expires_at)
            VALUES (#{tokenHash}, #{accountId}, TIMESTAMPADD(HOUR, 12, CURRENT_TIMESTAMP(3)))
            """)
    void createSession(String tokenHash, String accountId);

    @Select("""
            SELECT account_id FROM xj_session
            WHERE token_hash = #{tokenHash} AND expires_at > CURRENT_TIMESTAMP(3)
            """)
    String authenticate(String tokenHash);

    @Delete("DELETE FROM xj_session WHERE token_hash = #{tokenHash}")
    void revoke(String tokenHash);

    @Delete("DELETE FROM xj_session WHERE expires_at <= CURRENT_TIMESTAMP(3) LIMIT 100")
    void removeExpired();
}
