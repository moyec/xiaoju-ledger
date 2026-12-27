package cn.xiaoju.ledger.wechat;

import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Select;

@Mapper
public interface ContactMapper {
    // 使用单行结果显式包裹二进制列，避免 MyBatis 将 byte[] 当成多行返回值。
    record Contact(byte[] encryptedId) {}

    @Select("SELECT encrypted_id FROM xj_wechat_contact WHERE account_id = #{account}")
    Contact find(String account);

    default byte[] encrypted(String account) {
        var row = find(account);
        return row == null ? null : row.encryptedId();
    }

    @Insert("""
            INSERT INTO xj_wechat_contact (account_id, encrypted_id) VALUES (#{account}, #{cipher})
            AS n ON DUPLICATE KEY UPDATE encrypted_id = n.encrypted_id
            """)
    void store(String account, byte[] cipher);
}
