package cn.xiaoju.ledger.profile;

import cn.xiaoju.ledger.api.ApiException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.Set;

@Service
public class ProfileService {
    // 仅存包内头像代号，不接收图片地址、用户编号或其他账号的 ID。
    private static final Set<String> AVATARS = Set.of(
            "diary", "logo", "pig", "agent", "fish", "flower", "sleep", "crown");
    private final ProfileMapper profiles;

    ProfileService(ProfileMapper profiles) {
        this.profiles = profiles;
    }

    public record Profile(String userNo, String nickname, String avatar, long revision) {}
    public record Edit(String nickname, String avatar, Long revision) {}

    public Profile read(String account) {
        var profile = profiles.read(account);
        if (profile == null) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "UNAUTHORIZED", "请重新连接微信账号");
        }
        return profile;
    }

    @Transactional
    public Profile save(String account, Edit edit) {
        String name = edit.nickname() == null ? "" : edit.nickname().strip();
        if (name.isEmpty() || name.length() > 12 || name.codePoints().anyMatch(c ->
                Character.isISOControl(c) || Character.getType(c) == Character.SURROGATE)
                || name.codePoints().allMatch(c -> Character.isSpaceChar(c) || Character.getType(c) == Character.FORMAT)) {
            throw ApiException.invalid("请输入 1 到 12 个字的昵称");
        }
        if (edit.avatar() == null || !AVATARS.contains(edit.avatar())) {
            throw ApiException.invalid("请选择内置小橘头像");
        }
        if (edit.revision() == null || edit.revision() < 0) {
            throw ApiException.invalid("请重新读取个人信息");
        }
        // 两台设备同时编辑时只接受先提交的版本，另一端保留草稿供用户确认。
        if (profiles.save(account, name, edit.avatar(), edit.revision()) != 1) {
            throw new ApiException(HttpStatus.CONFLICT, "PROFILE_CHANGED", "个人信息已在其他设备修改，请重新核对");
        }
        return read(account);
    }
}
