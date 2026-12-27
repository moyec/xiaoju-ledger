package cn.xiaoju.ledger.book;

import cn.xiaoju.ledger.space.HistoryService;
import cn.xiaoju.ledger.space.SpaceMapper;
import cn.xiaoju.ledger.vip.Membership;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.*;
import java.util.*;

/** 开启同步后，即使小程序没有打开，也会按北京时间补齐到期的自动账单。 */
@Service
public class CycleService {
    private static final Logger LOG = LoggerFactory.getLogger(CycleService.class);
    private static final int BATCH = 100;
    private final Clock clock;
    private final ExtraMapper extras;
    private final SpaceMapper spaces;
    private final Membership vip;
    private final LedgerService ledger;
    private final HistoryService history;
    private final IncrementalSync sync;
    private final TransactionTemplate transactions;

    public CycleService(Clock clock, ExtraMapper extras, SpaceMapper spaces, Membership vip,
                        LedgerService ledger, HistoryService history, IncrementalSync sync,
                        TransactionTemplate transactions) {
        this.clock = clock;
        this.extras = extras;
        this.spaces = spaces;
        this.vip = vip;
        this.ledger = ledger;
        this.history = history;
        this.sync = sync;
        this.transactions = transactions;
    }

    @Scheduled(fixedDelay = 600000, initialDelay = 30000)
    public void postDue() {
        var today = LocalDate.now(clock.withZone(ZoneId.of("Asia/Shanghai")));
        for (String id : extras.dueBooks(today.toString())) {
            try {
                post(id, today);
            } catch (RuntimeException error) {
                LOG.warn("周期账单未入账，下次重试，异常类型 {}", error.getClass().getSimpleName());
            }
        }
    }

    public void post(String id, LocalDate today) {
        transactions.executeWithoutResult(status -> {
            var space = spaces.lock(id);
            if (space == null || "history".equals(space.kind())) return;
            boolean all = vip.active(space.ownerId());
            if (!all && !"main".equals(space.kind())) return;
            var snapshot = ledger.read(id);
            Book book = snapshot.book();
            if (book == null || book.extras() == null) return;
            var settings = book.extras();
            var rules = new ArrayList<>(settings.rules());
            var ids = new HashSet<String>();
            book.records().forEach(entry -> ids.add(entry.id()));
            var added = new ArrayList<Book.Entry>();
            int processed = 0;
            for (int i = 0; i < rules.size() && processed < BATCH; i++) {
                if (!all && i >= Membership.FREE_RULES) break;
                var rule = rules.get(i);
                if (!rule.auto() || rule.paused()) continue;
                var due = LocalDate.parse(rule.next());
                while (!due.isAfter(today) && processed < BATCH) {
                    // 服务端和本机使用完全相同的编号、时间和备注。规则进度与流水同一事务提交。
                    String entryId = CycleDates.entryId(rule.id(), due);
                    if (ids.add(entryId)) added.add(new Book.Entry(entryId, due.toString(), "00:00", rule.kind(),
                            rule.cat(), rule.method(), rule.value(), rule.note().isEmpty() ? rule.title() : rule.note()));
                    due = CycleDates.next(rule, due);
                    processed++;
                }
                rules.set(i, rule.advance(due.toString()));
            }
            if (processed == 0) return;
            history.checkpoint(space, "周期入账前", false);
            var updates = new ArrayList<IncrementalSync.Upsert>();
            for (var entry : added.reversed()) updates.add(new IncrementalSync.Upsert(entry, updates.size()));
            var next = new BookExtras(settings.templates(), rules, settings.assets(), settings.movements(),
                    settings.refunds(), settings.goal());
            var change = new IncrementalSync.Settings(book.name(), book.hide(), book.categories(), book.wallets(),
                    book.budgets(), next);
            sync.push(id, new IncrementalSync.Request(snapshot.revision(), UUID.randomUUID().toString(),
                    updates, List.of(), change));
        });
    }
}
