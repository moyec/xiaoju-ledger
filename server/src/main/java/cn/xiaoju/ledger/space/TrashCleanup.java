package cn.xiaoju.ledger.space;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/** 满 30 天即停止展示和恢复。分批物理清理，一本账失败不影响其他账本。 */
@Service
public class TrashCleanup {
    private static final Logger LOG = LoggerFactory.getLogger(TrashCleanup.class);
    private final TrashMapper trash;
    private final TransactionTemplate transactions;

    public TrashCleanup(TrashMapper trash, TransactionTemplate transactions) {
        this.trash = trash;
        this.transactions = transactions;
    }

    @Scheduled(fixedDelay = 300000, initialDelay = 120000)
    public void purgeExpired() {
        for (var id : trash.expired()) {
            try {
                transactions.executeWithoutResult(status -> {
                    // 删除时再核对期限。并发清理或状态已变化时不动任何快照。
                    if (trash.purge(id) == 1) trash.purgeHistory(id);
                });
            } catch (RuntimeException failure) {
                LOG.warn("过期账本清理已回滚，下次重试，异常类型 {}", failure.getClass().getSimpleName());
            }
        }
    }
}
