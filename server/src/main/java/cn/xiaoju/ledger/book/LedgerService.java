package cn.xiaoju.ledger.book;

import cn.xiaoju.ledger.api.ApiException;
import com.fasterxml.jackson.annotation.JsonProperty;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.util.regex.Pattern;

@Service
public class LedgerService {
    private static final Pattern MUTATION_ID = Pattern.compile("[a-zA-Z0-9_-]{8,64}");
    private final LedgerMapper mapper;
    private final LedgerDetails details;
    private final ChangeMapper changes;
    private final BookValidator validator;

    public LedgerService(LedgerMapper mapper, LedgerDetails details, BookValidator validator, ChangeMapper changes) {
        this.mapper = mapper;
        this.details = details;
        this.validator = validator;
        this.changes = changes;
    }

    public record Snapshot(long revision, String mutationId, Book book) {}
    public record Change(@JsonProperty(required = true) long expectedRevision, String mutationId, Book book) {}
    public record Receipt(long revision, String mutationId) {}

    /** 所有查询共享同一份一致性快照，避免并发提交时把不同版本的表拼在一起。 */
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Snapshot read(String accountId) {
        var head = mapper.read(accountId);
        if (head == null) return new Snapshot(0, null, null);
        return new Snapshot(head.revision(), head.mutationId(), details.load(accountId).toBook(head));
    }

    static void validateRequest(long base, String id) {
        if (base < 0 || base >= 9_007_199_254_740_991L || id == null || !MUTATION_ID.matcher(id).matches()) {
            throw ApiException.invalid("版本或请求编号无效");
        }
    }

    LedgerMapper.Head lock(String accountId) {
        // 在第一次普通查询建立快照之前锁定同一账户，包含两台设备同时首次上传的情况。
        if (mapper.lockAccount(accountId) == null) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "UNAUTHORIZED", "账户已失效，请重新登录");
        }
        return mapper.read(accountId);
    }

    @Transactional(isolation = Isolation.REPEATABLE_READ)
    public Receipt write(String accountId, Change change) {
        long base = change.expectedRevision();
        String id = change.mutationId();
        validateRequest(base, id);
        Book book = change.book();
        validator.validate(book);
        var head = lock(accountId);
        long current = head == null ? 0 : head.revision();
        if (current != base) {
            // 响应丢失时，仅同一版本、同一请求编号和相同账本内容可以复用原回执。
            if (head != null && current == base + 1 && id.equals(head.mutationId())
                    && book.equals(details.load(accountId).toBook(head))) {
                return new Receipt(current, id);
            }
            throw conflict();
        }

        var before = head == null ? LedgerDetails.State.empty() : details.load(accountId);
        if (head == null) {
            mapper.insert(accountId, id, book);
        } else if (mapper.advance(accountId, base, id, book) != 1) {
            throw conflict();
        }
        details.save(accountId, before, book);
        // 整本导入会改变任意账单及顺序。旧客户端下次同步须重新建立基准。
        if (head != null) changes.prune(accountId, base);
        return new Receipt(base + 1, id);
    }

    static ApiException conflict() {
        return new ApiException(HttpStatus.CONFLICT, "REVISION_CONFLICT", "云端账本已变更，请核对两个版本");
    }
}
