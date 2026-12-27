package cn.xiaoju.ledger.space;

import cn.xiaoju.ledger.api.ApiException;
import cn.xiaoju.ledger.space.SpaceMapper.Space;
import cn.xiaoju.ledger.vip.Membership;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.*;

import java.nio.charset.StandardCharsets;
import java.security.*;
import java.time.ZoneOffset;
import java.util.*;

@Service
public class SpaceService {
    private final SpaceMapper mapper;
    private final Membership vip;
    private final TrashMapper trash;
    private final SecureRandom random = new SecureRandom();

    public SpaceService(SpaceMapper mapper, Membership vip, TrashMapper trash) {
        this.mapper = mapper;
        this.vip = vip;
        this.trash = trash;
    }

    public record Item(String id, String title, String kind, boolean owner, boolean writable, boolean premium,
                       long premiumUntil, long generation) {}
    public record Recycled(String id, String title, String kind, long generation, long deletedAt, long expiresAt) {}
    public record Form(String title, String kind) {}
    public record Join(String token, String alias) {}
    public record Invitation(String token, int hours) {}

    public List<Item> list(String account) {
        return mapper.list(account).stream().map(book -> item(account, book)).toList();
    }

    private Item item(String account, Space book) {
        var status = vip.status(book.ownerId());
        boolean active = status.active();
        return new Item(book.id(), book.title(), book.kind(), book.ownerId().equals(account),
                active || "main".equals(book.kind()), active, status.expiresAt(), book.generation());
    }

    /** 对客户端传入的账本编号逐次检查。写入前先锁账本，与移除成员和退出共享串行。 */
    public Space access(String account, String id, boolean write, long generation) {
        if (id == null) id = account;
        if (!validId(id)) throw denied();
        var book = write ? mapper.lock(id) : mapper.byId(id);
        if (book == null || book.generation() != generation || "history".equals(book.kind()) ||
                !book.ownerId().equals(account) && !("family".equals(book.kind()) && mapper.joined(id, account))) {
            throw denied();
        }
        if (write && !"main".equals(book.kind())) vip.requireVip(book.ownerId());
        return book;
    }

    public Space owner(String account, String id, boolean write, long generation) {
        var book = access(account, id, write, generation);
        if (!account.equals(book.ownerId())) throw denied();
        return book;
    }

    @Transactional
    public Item create(String account, Form form) {
        vip.requireVip(account);
        if (!"private".equals(form.kind()) && !"family".equals(form.kind())) throw ApiException.invalid("账本类型无效");
        String id = UUID.randomUUID().toString();
        mapper.create(id, account, title(form.title()), form.kind(), null, null);
        return item(account, mapper.byId(id));
    }

    /** 只返回本人仍可恢复的账本，不返回账单内容或原成员资料。 */
    public List<Recycled> recycled(String account) {
        return trash.list(account).stream().map(row -> new Recycled(
                row.id(), row.title(), row.kind(), row.generation(),
                row.deletedAt().toInstant(ZoneOffset.UTC).toEpochMilli(),
                row.deletedAt().plusDays(TrashMapper.DAYS).toInstant(ZoneOffset.UTC).toEpochMilli())).toList();
    }

    /** 删除与撤销共享在同一事务内提交。会员到期也允许创建者整理自己的账本。 */
    @Transactional
    public void recycle(String account, String id, long generation) {
        if (account.equals(id)) throw ApiException.invalid("日常账本不能删除");
        if (!validId(id) || trash.recycle(account, id, generation) != 1) throw denied();
        mapper.cancel(id);
        mapper.disband(id);
    }

    /** 仅恢复原账本与快照。恢复次数增加，删除前的同步请求和旧缓存不能继续写入。 */
    @Transactional
    public Item restore(String account, String id, long generation) {
        if (!validId(id) || trash.restore(account, id, generation) != 1) {
            throw new ApiException(HttpStatus.NOT_FOUND, "BOOK_TRASH_MISSING", "账本已恢复、已过期或不在你的回收站");
        }
        return item(account, mapper.byId(id));
    }

    @Transactional
    public Item rename(String account, String id, String title, long generation) {
        owner(account, id, true, generation);
        mapper.rename(id, title(title));
        return item(account, mapper.byId(id));
    }

    public List<SpaceMapper.Participant> members(String account, String id, long generation) {
        owner(account, id, false, generation);
        return mapper.members(id);
    }

    @Transactional
    public Invitation invite(String account, String id, long generation) {
        var book = owner(account, id, true, generation);
        if (!"family".equals(book.kind())) throw denied();
        var token = new byte[18];
        random.nextBytes(token);
        String code = Base64.getUrlEncoder().withoutPadding().encodeToString(token);
        mapper.cancel(id);
        mapper.invite(id, hash(code));
        return new Invitation(code, 24);
    }

    @Transactional
    public void cancel(String account, String id, long generation) {
        lockedOwner(account, id, generation);
        mapper.cancel(id);
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public Item accept(String account, Join request) {
        if (request.token() == null || !request.token().matches("[A-Za-z0-9_-]{24}")) throw expired();
        if (request.alias() == null || request.alias().isBlank() || request.alias().length() > 12) {
            throw ApiException.invalid("请输入 1 到 12 个字的家庭昵称");
        }
        String digest = hash(request.token());
        String id = mapper.invited(digest);
        if (id == null) throw expired();
        var space = mapper.lock(id);
        if (space == null || !"family".equals(space.kind())) throw expired();
        if (space.ownerId().equals(account) || mapper.joined(id, account)) throw ApiException.invalid("你已在此账本中");
        vip.requireVip(space.ownerId());
        if (mapper.consume(id, digest) != 1) throw expired();
        mapper.join(id, account, request.alias().strip());
        return item(account, space);
    }

    // 会员到期也可以退出、撤销邀请或移除成员。
    @Transactional
    public void remove(String account, String id, String member, long generation) {
        if (!validId(id) || !validId(member)) throw denied();
        var book = mapper.lock(id);
        if (book == null || book.generation() != generation || !"family".equals(book.kind()) ||
                !account.equals(member) && !account.equals(book.ownerId())) throw denied();
        if (mapper.remove(id, member) != 1) throw denied();
    }

    private void lockedOwner(String account, String id, long generation) {
        if (!validId(id)) throw denied();
        var space = mapper.lock(id);
        if (space == null || space.generation() != generation ||
                !"family".equals(space.kind()) || !account.equals(space.ownerId())) throw denied();
    }

    private static String title(String value) {
        if (value == null || value.isBlank() || value.length() > 16) throw ApiException.invalid("账本名称为 1 到 16 个字");
        return value.strip();
    }

    private static boolean validId(String id) {
        return id != null && id.matches("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}");
    }

    private static ApiException denied() {
        return new ApiException(HttpStatus.FORBIDDEN, "BOOK_ACCESS", "没有该账本的访问权限，请重新选择账本");
    }

    private static ApiException expired() {
        return ApiException.invalid("邀请码无效、已使用或已过期");
    }

    private static String hash(String code) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(code.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }
}
