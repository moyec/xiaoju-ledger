package cn.xiaoju.ledger.reminder;

public interface ReminderChannel {
    String template();
    void bind(String account, String code);
    void send(ReminderMapper.Row row);
}
