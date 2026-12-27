package cn.xiaoju.ledger.profile;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

/** 个人信息归微信账号。首次编辑前只回退到本人日常账本的历史昵称。 */
@Mapper
interface ProfileMapper {
    // 编号用十进制字符串传给小程序，避免 JavaScript 对大整数取近似值。
    @Select("""
            SELECT CAST(a.user_no AS CHAR) AS user_no,
                   COALESCE(NULLIF(a.nickname,''),NULLIF(l.nickname,''),'小橘同学') AS nickname,
                   a.avatar, a.profile_revision AS revision
            FROM xj_account a LEFT JOIN xj_ledger l ON l.account_id = a.id
            WHERE a.id = #{account}
            """)
    ProfileService.Profile read(String account);

    @Update("""
            UPDATE xj_account
            SET nickname=#{nickname}, avatar=#{avatar}, profile_revision=profile_revision+1
            WHERE id=#{account} AND profile_revision=#{revision}
            """)
    int save(String account, String nickname, String avatar, long revision);
}
