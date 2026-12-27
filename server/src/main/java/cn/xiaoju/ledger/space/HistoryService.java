package cn.xiaoju.ledger.space;

import cn.xiaoju.ledger.api.ApiException;
import cn.xiaoju.ledger.book.LedgerMapper;
import cn.xiaoju.ledger.book.LedgerService;
import cn.xiaoju.ledger.space.SpaceMapper.Space;
import cn.xiaoju.ledger.vip.Membership;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;

/** 快照使用独立的只读账本和相同的分表结构，普通同步不能直接读写快照。 */
@Service
public class HistoryService {
    private static final int LIMIT = 5;
    private final SpaceMapper mapper;
    private final SpaceService access;
    private final LedgerService ledger;
    private final LedgerMapper heads;
    private final Membership vip;
    private final Clock clock;

    public HistoryService(SpaceMapper mapper, SpaceService access, LedgerService ledger, LedgerMapper heads,
                          Membership vip, Clock clock) {
        this.mapper = mapper;
        this.access = access;
        this.ledger = ledger;
        this.heads = heads;
        this.vip = vip;
        this.clock = clock;
    }

    public record Version(String id, String title, long revision, long createdAt) {}

    @Transactional(readOnly = true)
    public List<Version> list(String account, String id, long generation) {
        access.owner(account, id, false, generation);
        return mapper.history(id).stream().map(h -> new Version(h.id(), h.title(), h.sourceRev(),
                h.createdAt().toInstant(ZoneOffset.UTC).toEpochMilli())).toList();
    }

    @Transactional
    public List<Version> capture(String account, String id, long generation) {
        var current = access.owner(account, id, true, generation);
        vip.requireVip(account);
        if (heads.read(id) == null) throw ApiException.invalid("请先同步账本");
        checkpoint(current, "手动保存", true);
        return list(account, id, generation);
    }

    /** 调用方已在当前事务中锁定来源账本。增量写每天最多自动保留一份，整本替换单独留存。 */
    public void checkpoint(Space book, String reason, boolean force) {
        if (!vip.active(book.ownerId())) return;
        var head = heads.read(book.id());
        if (head == null) return;
        var history = mapper.history(book.id());
        if (!history.isEmpty()) {
            var latest = history.getFirst();
            if (latest.sourceRev() == head.revision()) return;
            if (!force && latest.createdAt().plusDays(1).isAfter(LocalDateTime.now(clock))) return;
        }
        String id = UUID.randomUUID().toString();
        var snapshot = ledger.read(book.id());
        mapper.create(id, book.ownerId(), reason, "history", book.id(), snapshot.revision());
        ledger.write(id, new LedgerService.Change(0L, UUID.randomUUID().toString(), snapshot.book()));
        for (int i = LIMIT - 1; i < history.size(); i++) mapper.prune(book.id(), history.get(i).id());
    }

    @Transactional(readOnly = true)
    public LedgerService.Snapshot read(String account, String id, String checkpoint, long generation) {
        access.owner(account, id, false, generation);
        vip.requireVip(account);
        var saved = mapper.byId(checkpoint);
        if (saved == null || !"history".equals(saved.kind()) || !id.equals(saved.sourceId())
                || !account.equals(saved.ownerId())) throw ApiException.invalid("该快照不存在");
        return ledger.read(saved.id());
    }
}
