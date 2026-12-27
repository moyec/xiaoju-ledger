package cn.xiaoju.ledger.book;

import cn.xiaoju.ledger.space.SpaceMapper;
import cn.xiaoju.ledger.vip.Membership;
import org.springframework.stereotype.Component;

import java.util.*;

import static cn.xiaoju.ledger.vip.Membership.*;

/** 会员上限由服务端校验。过期后保留已有项目，允许暂停、移除和普通收支同步。 */
@Component
public class ExtraPolicy {
    private final SpaceMapper spaces;
    private final Membership members;

    public ExtraPolicy(SpaceMapper spaces, Membership members) {
        this.spaces = spaces;
        this.members = members;
    }

    void check(String book, BookExtras previous, BookExtras current,
               List<String> removedCats, List<String> removedWallets) {
        if (current == null || Objects.equals(previous, current)) return;
        String owner = spaces.byId(book).ownerId();
        if (members.active(owner)) return;
        var old = BookExtras.orEmpty(previous);
        if (current.goal() != 0 && current.goal() != old.goal()) throw vipOnly();
        // 会员到期后依然可以整理日常账本。仅允许替换确实被删除的引用，金额、时间等仍逐项校验。
        var cats = new Replacements(removedCats);
        var wallets = new Replacements(removedWallets);
        var movements = new HashMap<String, BookExtras.Movement>();
        for (var move : old.movements()) movements.put(move.id(), move);
        for (var move : current.movements()) {
            var earlier = movements.get(move.id());
            if (earlier == null || !move.equals(new BookExtras.Movement(earlier.id(), earlier.type(),
                    wallets.resolve(earlier.src(), move.src()), wallets.resolve(earlier.dest(), move.dest()),
                    earlier.date(), earlier.value(), earlier.note()))) throw vipOnly();
        }
        var templates = new HashMap<String, BookExtras.Template>();
        for (var saved : old.templates()) templates.put(saved.id(), saved);
        for (int i = FREE_TEMPLATES; i < current.templates().size(); i++) {
            var template = current.templates().get(i);
            var earlier = templates.get(template.id());
            if (earlier == null || !template.equals(new BookExtras.Template(earlier.id(), earlier.title(),
                    earlier.kind(), cats.resolve(earlier.cat(), template.cat()),
                    wallets.resolve(earlier.method(), template.method()), earlier.value(), earlier.note()))) throw vipOnly();
        }
        var rules = new HashMap<String, BookExtras.Rule>();
        for (var rule : old.rules()) rules.put(rule.id(), rule);
        for (int i = FREE_RULES; i < current.rules().size(); i++) {
            var rule = current.rules().get(i);
            var earlier = rules.get(rule.id());
            if (earlier == null || !rule.equals(new BookExtras.Rule(earlier.id(), earlier.title(), earlier.kind(),
                    cats.resolve(earlier.cat(), rule.cat()), wallets.resolve(earlier.method(), rule.method()),
                    earlier.value(), earlier.note(), earlier.period(), earlier.start(), earlier.next(),
                    earlier.auto(), earlier.paused() || rule.paused()))) throw vipOnly();
        }
        // 防止通过把新项目插在列表头部绕过免费上限。
        if (current.templates().size() > FREE_TEMPLATES &&
                current.templates().stream().anyMatch(t -> !templates.containsKey(t.id()))) throw vipOnly();
        if (current.rules().size() > FREE_RULES && current.rules().stream().anyMatch(r -> !rules.containsKey(r.id()))) {
            throw vipOnly();
        }
    }

    /** 同次提交中，同一个已移除的编号只能迁往同一目标。目标存在性由 BookValidator 检查。 */
    private static final class Replacements {
        private final Set<String> removed;
        private final Map<String, String> targets = new HashMap<>();

        private Replacements(List<String> ids) {
            removed = Set.copyOf(ids);
        }

        String resolve(String before, String after) {
            if (before.equals(after)) return before;
            if (!removed.contains(before) || !targets.computeIfAbsent(before, id -> after).equals(after)) {
                throw vipOnly();
            }
            return after;
        }
    }
}
