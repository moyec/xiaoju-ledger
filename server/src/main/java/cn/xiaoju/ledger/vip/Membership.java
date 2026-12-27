package cn.xiaoju.ledger.vip;

import cn.xiaoju.ledger.api.ApiException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.*;

/** 权益以数据库中的有效期为准。所有变更均锁定同一用户，跨订单续费也按次顺序累计。 */
@Service
public class Membership {
    public static final int FREE_TEMPLATES = 3;
    public static final int FREE_RULES = 1;
    private final VipMapper mapper;
    private final Clock clock;

    public Membership(VipMapper mapper, Clock clock) {
        this.mapper = mapper;
        this.clock = clock;
    }

    public record Status(boolean active, boolean trialAvailable, int trialDays, long expiresAt,
                         int freeTemplates, int freeRules, boolean paused) {}

    public Status status(String id) {
        var member = mapper.member(id);
        var end = member == null ? null : member.expiresAt();
        int days=mapper.trialDays();
        boolean paused=member!=null && member.paused();
        return new Status(!paused && end!=null && end.isAfter(now()), member==null && days>0, days, millis(end),
                FREE_TEMPLATES, FREE_RULES, paused);
    }

    public boolean active(String id) {
        var member=mapper.member(id);
        return member!=null && !member.paused() && member.expiresAt()!=null && member.expiresAt().isAfter(now());
    }

    public void requireVip(String id) {
        if (!active(id)) throw vipOnly();
    }

    public static ApiException vipOnly() {
        return new ApiException(HttpStatus.FORBIDDEN, "VIP_REQUIRED", "此功能需要有效会员，已有账单仍可查看和导出");
    }

    @Transactional
    public Status trial(String id) {
        mapper.lockUser(id);
        if (mapper.member(id) != null) {
            throw new ApiException(HttpStatus.CONFLICT, "TRIAL_USED", "每个新账户仅可试用一次");
        }
        var start = now();
        int days=mapper.trialDays();
        if (days<1) throw ApiException.invalid("试用暂未开放");
        var end = start.plusDays(days);
        mapper.setExpiry(id, start, end);
        mapper.addRecord(id, null, "TRIAL", start, end);
        return status(id);
    }

    void grant(VipMapper.Order order) {
        var current = mapper.member(order.accountId());
        var now = now();
        var expiry = extend(current == null ? null : current.expiresAt(), now, order.months());
        mapper.setExpiry(order.accountId(), null, expiry);
        mapper.addRecord(order.accountId(), order.orderNo(), "PURCHASE", now, expiry);
    }

    /** 退款后按实际发放顺序重算，保留未退款的续订和原有试用期。 */
    void reverse(VipMapper.Order order) {
        String id = order.accountId();
        var now = now();
        var end = replay(id, now);
        mapper.setExpiry(id, null, end);
        mapper.addRecord(id, order.orderNo(), "REFUND", now, end);
    }

    /** 按真实发放次序重放。试用截止日期保留当时的值，不随新版试用配置改变。 */
    public LocalDateTime replay(String id, LocalDateTime fallback) {
        LocalDateTime end=null;
        for (var event:mapper.entitlementEvents(id)) {
            end=switch (event.action()) {
                case "PURCHASE" -> extend(end,event.occurredAt(),event.months());
                case "TRIAL" -> event.validUntil();
                default -> throw new IllegalStateException("不支持的权益类型");
            };
        }
        return end==null ? fallback : end;
    }

    // 数据库存 UTC，按北京日历增加自然月，月末自动落到目标月最后一天。
    static LocalDateTime extend(LocalDateTime end, LocalDateTime purchased, int months) {
        LocalDateTime start = end != null && end.isAfter(purchased) ? end : purchased;
        return start.plusHours(8).plusMonths(months).minusHours(8);
    }

    static long millis(LocalDateTime value) {
        return value == null ? 0 : value.toInstant(ZoneOffset.UTC).toEpochMilli();
    }

    public LocalDateTime now() {
        return LocalDateTime.ofInstant(clock.instant(), ZoneOffset.UTC).truncatedTo(java.time.temporal.ChronoUnit.MILLIS);
    }
}
