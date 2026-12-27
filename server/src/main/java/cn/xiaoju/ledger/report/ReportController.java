package cn.xiaoju.ledger.report;

import cn.xiaoju.ledger.api.ApiAccess;
import cn.xiaoju.ledger.api.ApiException;
import cn.xiaoju.ledger.vip.Membership;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.time.YearMonth;
import java.time.temporal.ChronoUnit;
import java.util.List;

@RestController
@RequestMapping("/api/v1/reports")
public class ReportController {
    private final Membership members;
    private final ReportMapper mapper;

    public ReportController(Membership members, ReportMapper mapper) {
        this.members = members;
        this.mapper = mapper;
    }

    @GetMapping("/compare")
    @Transactional(readOnly = true)
    public List<ReportMapper.Totals> compare(@RequestAttribute(ApiAccess.ACCOUNT) String account,
                                             @RequestParam String from, @RequestParam String to) {
        members.requireVip(account);
        if (!valid(from) || !valid(to)) throw ApiException.invalid("请选择有效月份");
        var start = YearMonth.parse(from);
        var end = YearMonth.parse(to);
        if (end.isBefore(start) || ChronoUnit.MONTHS.between(start, end) >= 12) {
            throw ApiException.invalid("一次可比较 1 至 12 个月");
        }
        return mapper.compare(account, start.atDay(1), end.plusMonths(1).atDay(1));
    }

    private static boolean valid(String month) {
        return month.matches("(19|20|21)[0-9]{2}-(0[1-9]|1[0-2])");
    }
}
