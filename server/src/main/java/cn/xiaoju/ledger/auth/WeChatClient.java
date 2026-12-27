package cn.xiaoju.ledger.auth;

/** 仅在服务端用一次性登录凭证换取身份。测试替身只存在于测试源码中。 */
@FunctionalInterface
public interface WeChatClient {
    String resolveOpenId(String code);

    record Identity(String openId, String sessionKey) {}

    default Identity exchange(String code) {
        return new Identity(resolveOpenId(code), "");
    }
}
