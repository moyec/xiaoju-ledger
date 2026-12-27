package cn.xiaoju.ledger.feedback;

import cn.xiaoju.ledger.api.ApiException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.*;

@Service
public class FeedbackService {
    private static final int PAGE_SIZE = 15, MESSAGES = 40;
    private static final Set<String> CATEGORIES = Set.of("issue", "idea", "other");
    private final FeedbackMapper mapper;

    public FeedbackService(FeedbackMapper mapper) {
        this.mapper = mapper;
    }

    public record Form(String requestId, String category, String content) {}
    public record Post(String requestId, String content) {}
    public record Read(long messageId) {}
    public record Item(long id, String category, String content, long createdAt, String reply, Long repliedAt,
                       String state, long lastMessageId, int messageCount, String lastContent, long lastAt,
                       String speaker, boolean unread, Long resolvedAt) {}
    public record Page(List<Item> items, long nextBefore) {}
    public record Recent(List<Item> items, long nextBefore, long total, boolean unread, boolean accepting) {}
    public record Message(long id, String speaker, String content, long createdAt) {}
    public record Conversation(Item item, List<Message> messages, long nextBefore) {}

    @Transactional
    public Item submit(String account, Form form) {
        requestId(form.requestId());
        if (form.category() == null || !CATEGORIES.contains(form.category())) throw ApiException.invalid("请选择反馈类型");
        var content = validate(form.content());
        // 唯一键保证并发重试只创建一个会话。请求号相同但内容不同必须拒绝。
        mapper.submit(account, form.requestId(), form.category(), content);
        var row = mapper.submitted(account, form.requestId());
        if (!row.category().equals(form.category()) || !row.content().equals(content)) throw changed();
        if (row.lastMessageId() == null) {
            if (!mapper.accepting()) throw new ApiException(HttpStatus.CONFLICT, "FEEDBACK_CLOSED", "暂时停止接收新反馈，已有会话仍可追问");
            append(row, account, new Post("original", content));
            row = mapper.byId(row.id());
        }
        return item(row);
    }

    public Page mine(String account, long before) { return mine(account, before, false); }

    public Page mine(String account, long before, boolean recent) {
        long cursor = cursor(before);
        var rows = recent ? mapper.recent(account, cursor, PAGE_SIZE + 1) : mapper.mine(account, cursor, PAGE_SIZE + 1);
        return page(rows, recent);
    }

    /** 总数和未读点覆盖本人的全部会话，分页切换时仍然准确。 */
    @Transactional(readOnly = true)
    public Recent recent(String account,long before) {
        var page = mine(account,before,true);
        var stats = mapper.summary(account);
        return new Recent(page.items(),page.nextBefore(),stats.total(),stats.unread(),mapper.accepting());
    }

    @Transactional(readOnly = true)
    public Conversation conversation(String account, long id, long before) {
        return history(require(mapper.byId(id), account), before);
    }

    /** 只允许已登录的本人更新读到的位置。跨设备迟到的回执不能把已读游标往回移动。 */
    public void read(String account, long id, long message) {
        if (message < 1 || mapper.read(id, account, message) == 0) {
            var row = require(mapper.byId(id), account);
            if (message < 1 || message > row.readMessageId()) throw ApiException.invalid("消息位置无效");
        }
    }

    @Transactional
    public Item follow(String account, long id, Post post) {
        // 和首次提交一样，作者只取登录账户，同一会话的追加由行锁串行化。
        var row = require(mapper.lock(id), account);
        append(row, account, post);
        return item(mapper.byId(id));
    }

    private Conversation history(FeedbackMapper.Row row, long before) {
        var page = mapper.messages(row.id(), cursor(before), MESSAGES + 1);
        var items = page.stream().limit(MESSAGES)
                .map(m -> new Message(m.id(), m.speaker(), m.content(), millis(m.createdAt()))).toList().reversed();
        return new Conversation(item(row), items, page.size() > MESSAGES ? items.getFirst().id() : 0);
    }

    private static FeedbackMapper.Row require(FeedbackMapper.Row row, String owner) {
        if (row == null || !owner.equals(row.accountId())) {
            throw new ApiException(HttpStatus.NOT_FOUND, "NO_FEEDBACK", "这条反馈已不存在");
        }
        return row;
    }

    private void append(FeedbackMapper.Row row, String author, Post post) {
        requestId(post.requestId());
        var content = validate(post.content());
        var prior = mapper.sent(row.id(), author, post.requestId());
        if (prior != null) {
            if (!prior.content().equals(content)) throw changed();
            return;
        }
        mapper.append(row.id(), author, post.requestId(), content);
        mapper.advance(row.id(), mapper.sent(row.id(), author, post.requestId()));
    }

    private static String validate(String value) {
        if (value == null || value.isBlank() || value.length() > 500 ||
                value.codePoints().anyMatch(c -> Character.isISOControl(c) && c != '\n' && c != '\r' && c != '\t')) {
            throw ApiException.invalid("请输入 1 到 500 个字的有效内容");
        }
        return value.strip();
    }

    private static void requestId(String request) {
        if (request == null || !request.matches("[0-9a-zA-Z_-]{8,64}")) throw ApiException.invalid("反馈请求号无效");
    }

    private static ApiException changed() {
        return new ApiException(HttpStatus.CONFLICT, "FEEDBACK_CHANGED", "会话已更新，请核对最新消息");
    }

    private static long cursor(long before) {
        if (before < 0) throw ApiException.invalid("分页位置无效");
        return before == 0 ? Long.MAX_VALUE : before;
    }

    private static Page page(List<FeedbackMapper.Row> rows, boolean recent) {
        var items = rows.stream().limit(PAGE_SIZE).map(FeedbackService::item).toList();
        long next = rows.size() > PAGE_SIZE ? (recent ? items.getLast().lastMessageId() : items.getLast().id()) : 0;
        return new Page(items, next);
    }

    private static Long millis(LocalDateTime value) {
        return value == null ? null : value.toInstant(ZoneOffset.UTC).toEpochMilli();
    }

    private static Item item(FeedbackMapper.Row row) {
        return new Item(row.id(), row.category(), row.content(), millis(row.createdAt()), row.reply(),
                millis(row.repliedAt()), row.state(), row.lastMessageId(), row.messageCount(), row.lastContent(),
                millis(row.lastAt()), row.speaker(), "STAFF".equals(row.speaker()) && row.lastMessageId() > row.readMessageId(),
                millis(row.resolvedAt()));
    }
}
