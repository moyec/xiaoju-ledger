package cn.xiaoju.ledger.book;

import cn.xiaoju.ledger.api.ApiAccess;
import cn.xiaoju.ledger.space.HistoryService;
import cn.xiaoju.ledger.space.SpaceService;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

/** 先校验会话对指定账本的权限，再在同一事务里同步。省略 book 即操作个人默认账本。 */
@RestController
@RequestMapping("/api/v1/ledger")
public class LedgerController {
    private final LedgerService service;
    private final IncrementalSync sync;
    private final SpaceService spaces;
    private final HistoryService history;

    public LedgerController(LedgerService service, IncrementalSync sync, SpaceService spaces, HistoryService history) {
        this.service = service;
        this.sync = sync;
        this.spaces = spaces;
        this.history = history;
    }

    @GetMapping("/changes")
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public IncrementalSync.Result changes(@RequestAttribute(ApiAccess.ACCOUNT) String accountId,
                                          @RequestParam(required = false) String book, @RequestParam long since,
                                          @RequestParam(defaultValue = "0") long generation) {
        return sync.pull(spaces.access(accountId, book, false, generation).id(), since);
    }

    @PutMapping("/changes")
    @Transactional(isolation = Isolation.REPEATABLE_READ)
    public LedgerService.Receipt apply(@RequestAttribute(ApiAccess.ACCOUNT) String accountId,
                                       @RequestParam(required = false) String book,
                                       @RequestParam(defaultValue = "0") long generation,
                                       @RequestBody IncrementalSync.Request request) {
        var space = spaces.access(accountId, book, true, generation);
        history.checkpoint(space, "自动保存", false);
        return sync.push(space.id(), request);
    }

    @GetMapping
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public LedgerService.Snapshot read(@RequestAttribute(ApiAccess.ACCOUNT) String accountId,
                                        @RequestParam(required = false) String book,
                                        @RequestParam(defaultValue = "0") long generation) {
        return service.read(spaces.access(accountId, book, false, generation).id());
    }

    @PutMapping
    @Transactional(isolation = Isolation.REPEATABLE_READ)
    public LedgerService.Receipt write(@RequestAttribute(ApiAccess.ACCOUNT) String accountId,
                                       @RequestParam(required = false) String book,
                                       @RequestParam(defaultValue = "0") long generation,
                                       @RequestBody LedgerService.Change change) {
        var space = spaces.access(accountId, book, true, generation);
        history.checkpoint(space, "整本替换前", true);
        return service.write(space.id(), change);
    }
}
