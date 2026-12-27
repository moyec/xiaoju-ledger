package cn.xiaoju.ledger.wechat;

import cn.xiaoju.ledger.reminder.ReminderChannel;
import cn.xiaoju.ledger.reminder.ReminderMapper;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.time.format.DateTimeFormatter;
import java.util.Map;

@Component
public class WeChatReminder implements ReminderChannel {
    private final WeChatApi api;
    private final WeChatContact contacts;
    private final String template;
    private final String messageKey;
    private final String timeKey;

    public WeChatReminder(WeChatApi api, WeChatContact contacts,
                          @Value("${wechat.reminder.enabled:false}") boolean enabled,
                          @Value("${wechat.reminder.template-id:}") String template,
                          @Value("${wechat.reminder.message-field:thing1}") String messageKey,
                          @Value("${wechat.reminder.time-field:time2}") String timeKey) {
        this.api = api;
        this.contacts = contacts;
        this.template = enabled ? template : "";
        this.messageKey = messageKey;
        this.timeKey = timeKey;
        if (enabled && (template.isBlank() || !contacts.configured() || timeKey.equals(messageKey))) {
            throw new IllegalStateException("启用微信提醒前请检查订阅模板、字段和密钥");
        }
    }

    public String template() { return template; }

    public void bind(String account, String code) {
        if (template.isBlank()) throw WeChatContact.unavailable();
        contacts.bind(account, code);
    }

    public void send(ReminderMapper.Row row) {
        if (template.isBlank()) throw WeChatContact.unavailable();
        var time = row.dueAt().plusHours(8).format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm"));
        var data = Map.of(messageKey, Map.of("value", "今天还有收支要记吗"), timeKey, Map.of("value", time));
        api.send("/cgi-bin/message/subscribe/send", Map.of("touser", contacts.openId(row.accountId()),
                "template_id", template, "page", "pages/main/index", "data", data));
    }
}
