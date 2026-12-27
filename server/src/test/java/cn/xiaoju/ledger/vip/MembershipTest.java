package cn.xiaoju.ledger.vip;

import org.junit.jupiter.api.Test;
import java.time.LocalDateTime;
import static org.junit.jupiter.api.Assertions.assertEquals;

class MembershipTest {
    @Test
    void extendsByCalendarMonthsInBeijingRatherThanUtc() {
        // 1 月 31 日 00:30 北京时间在数据库中是前一日 16:30 UTC。
        var paid = LocalDateTime.parse("2024-01-30T16:30");
        var leapDay = LocalDateTime.parse("2024-02-28T16:30");
        assertEquals(leapDay, Membership.extend(null, paid, 1));
        assertEquals(LocalDateTime.parse("2024-05-28T16:30"), Membership.extend(leapDay, paid, 3));
        assertEquals(LocalDateTime.parse("2025-02-27T16:30"), Membership.extend(paid, leapDay, 12));
    }
}
