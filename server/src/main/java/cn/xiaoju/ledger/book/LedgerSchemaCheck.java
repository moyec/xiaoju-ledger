package cn.xiaoju.ledger.book;

import org.springframework.beans.factory.InitializingBean;
import org.springframework.jdbc.BadSqlGrammarException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** 在监听端口前确认选中了分表库。只查列定义，避免旧库因未登录请求也返回 401 而被误判为就绪。 */
@Component
final class LedgerSchemaCheck implements InitializingBean {
    private final JdbcTemplate database;

    LedgerSchemaCheck(JdbcTemplate database) {
        this.database = database;
    }

    @Override
    public void afterPropertiesSet() {
        try {
            database.execute("""
                    SELECT a.id, a.identity_hash, a.created_at,
                           s.token_hash, s.account_id, s.expires_at,
                           l.account_id, l.revision, l.mutation_id, l.book_version, l.nickname, l.hide_amount, l.updated_at,
                           c.account_id, c.category_id, c.name, c.icon, c.kind, c.enabled, c.sort_order,
                           w.account_id, w.wallet_id, w.name, w.icon, w.enabled, w.sort_order,
                           r.account_id, r.record_id, r.record_date, r.record_time, r.kind, r.category_id,
                           r.wallet_id, r.amount_fen, r.note, r.sort_order,
                           b.account_id, b.budget_month, b.total_fen,
                           p.account_id, p.budget_month, p.category_id, p.amount_fen
                    FROM xj_account a, xj_session s, xj_ledger l, xj_category c, xj_wallet w,
                         xj_record r, xj_budget b, xj_budget_part p
                    LIMIT 0
                    """);
            database.execute("""
                    SELECT c.account_id, c.revision, c.mutation_id, c.payload_hash, c.settings_changed,
                           r.account_id, r.record_id, r.revision
                    FROM xj_sync_commit c, xj_record_change r LIMIT 0
                    """);
            database.execute("""
                    SELECT a.user_no,a.nickname,a.avatar,a.profile_revision,f.state,f.content,f.last_message_id,f.read_message_id,f.message_count,f.resolved_at,
                           m.author,g.paused,v.valid_until,p.shipped_at,c.trial_enabled,c.trial_days,c.feedback_enabled
                    FROM xj_account a,xj_feedback f,xj_feedback_message m,xj_app_setting c,
                         xj_vip_member g,xj_vip_record v,xj_vip_order p LIMIT 0
                    """);
            database.execute("""
                    SELECT s.owner_id, s.deleted_at, s.generation, m.alias, i.token_hash, p.price_fen, v.trial_at, o.amount_fen, r.action,
                           u.wx_refund_id, u.merchant_refund_id, u.refund_fen,
                           c.encrypted_id, n.due_at, g.goal_fen, t.title, y.next_date, a.opening_fen,
                           f.record_id, d.move_type
                    FROM xj_book_space s, xj_book_member m, xj_book_invite i, xj_vip_plan p,
                         xj_vip_member v, xj_vip_order o, xj_vip_record r, xj_vip_refund u, xj_wechat_contact c, xj_reminder n,
                         xj_book_goal g, xj_template t, xj_cycle y, xj_asset a, xj_refund f, xj_movement d LIMIT 0
                    """);
        } catch (BadSqlGrammarException e) {
            throw new IllegalStateException("请检查数据源和表结构，初次启动前请在独立空库执行随附的建表脚本。", e);
        }
    }
}
