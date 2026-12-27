package cn.xiaoju.ledger.reminder;

import cn.xiaoju.ledger.api.ApiException;
import cn.xiaoju.ledger.vip.VipMapper;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.*;

@Service
public class ReminderService {
    private final ReminderMapper mapper;
    private final ReminderChannel channel;
    private final Clock clock;
    private final VipMapper accounts;
    private final TransactionTemplate tx;

    public ReminderService(ReminderMapper mapper, ReminderChannel channel, Clock clock, VipMapper accounts,
                           TransactionTemplate tx) {
        this.mapper = mapper;
        this.channel = channel;
        this.clock = clock;
        this.accounts = accounts;
        this.tx = tx;
    }

    public record Request(String code, String time, String templateId, String receiptId) {}
    public record Status(String templateId, String time, long dueAt, String state) {}

    public Status read(String id) {
        var row = mapper.find(id);
        return row == null ? new Status(channel.template(), "", 0, "NONE")
                : new Status(channel.template(), row.timeText(), row.dueAt().toInstant(ZoneOffset.UTC).toEpochMilli(), row.state());
    }

    public Status schedule(String id, Request request) {
        if (channel.template().isBlank() || !channel.template().equals(request.templateId())) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "REMINDER_DISABLED", "微信提醒暂未开放");
        }
        if (request.time() == null || !request.time().matches("([01][0-9]|2[0-3]):[0-5][0-9]")
                || request.receiptId() == null || !request.receiptId().matches("[A-Za-z0-9_-]{8,64}")) {
            throw ApiException.invalid("请核对提醒时间");
        }
        channel.bind(id, request.code());
        return tx.execute(status -> {
            accounts.lockUser(id);
            var old = mapper.find(id);
            if (old != null && old.receiptId().equals(request.receiptId())) return read(id);
            if (old != null && "SENDING".equals(old.state())) throw ApiException.invalid("正在发送，请稍后再试");
            var now = LocalDateTime.now(clock).plusHours(8);
            var due = LocalDateTime.of(now.toLocalDate(), LocalTime.parse(request.time()));
            if (!due.isAfter(now)) due = due.plusDays(1);
            mapper.set(new ReminderMapper.Row(id, request.time(), due.minusHours(8), "WAITING", request.receiptId()));
            return read(id);
        });
    }

    public Status cancel(String id) {
        if (mapper.cancel(id) == 0 && mapper.find(id) != null) throw ApiException.invalid("提醒正在发送");
        return read(id);
    }

    /** 一次授权对应一次发送。先领取再投递，不确定是否送达时不自动重复推送。 */
    @Scheduled(fixedDelay = 30000, initialDelay = 20000)
    public void sendDue() {
        if (channel.template().isBlank()) return;
        var now = LocalDateTime.now(clock);
        mapper.expired(now.minusMinutes(15));
        for (var row : mapper.due(now)) {
            if (mapper.transition(row, "WAITING", "SENDING") != 1) continue;
            String result = "FAILED";
            try {
                if (row.dueAt().isAfter(now.minusMinutes(15))) {
                    channel.send(row);
                    result = "SENT";
                }
            } catch (RuntimeException ignored) {
                // 失败状态会显示在客户端，等待用户再次订阅。
            }
            mapper.transition(row, "SENDING", result);
        }
    }
}
