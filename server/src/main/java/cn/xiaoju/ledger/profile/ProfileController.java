package cn.xiaoju.ledger.profile;

import cn.xiaoju.ledger.api.ApiAccess;
import org.springframework.web.bind.annotation.*;

/** 只使用 ApiAccess 验证的登录账户，与当前打开的个人或家庭账本无关。 */
@RestController
@RequestMapping("/api/v1/profile")
public class ProfileController {
    private final ProfileService profiles;

    public ProfileController(ProfileService profiles) {
        this.profiles = profiles;
    }

    @GetMapping
    ProfileService.Profile mine(@RequestAttribute(ApiAccess.ACCOUNT) String account) {
        return profiles.read(account);
    }

    @PutMapping
    ProfileService.Profile update(@RequestAttribute(ApiAccess.ACCOUNT) String account,
                                  @RequestBody ProfileService.Edit edit) {
        return profiles.save(account, edit);
    }
}
