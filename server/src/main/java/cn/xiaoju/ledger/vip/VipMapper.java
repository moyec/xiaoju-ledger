package cn.xiaoju.ledger.vip;

import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.time.LocalDateTime;
import java.util.List;

@Mapper
public interface VipMapper {
    record Plan(String code, String title, int months, int priceFen, String productId, boolean recommended) {}
    record Member(LocalDateTime trialAt, LocalDateTime expiresAt, boolean paused) {}
    record Order(String orderNo, String accountId, String planCode, String title, int months, int amountFen,
                 String productId, int environment, String state, String tradeNo, boolean delivered,
                 LocalDateTime createdAt) {}
    record Event(String action, LocalDateTime occurredAt, LocalDateTime validUntil, Integer months) {}
    record Refund(String wxRefundId, String merchantRefundId, String orderNo, String tradeNo, int refundFen) {}

    String PLAN = "SELECT code, title, months, price_fen, product_id, recommended FROM xj_vip_plan WHERE enabled = 1 ";
    String ORDER = """
            SELECT order_no, account_id, plan_code, title, months, amount_fen, product_id,
                   environment, state, trade_no, delivered, created_at FROM xj_vip_order
            """;

    @Select(PLAN + "ORDER BY sort_order, code")
    List<Plan> plans();

    @Select(PLAN + "AND code = #{code} FOR SHARE")
    Plan plan(String code);

    @Select("SELECT trial_at, expires_at, paused FROM xj_vip_member WHERE account_id = #{id}")
    Member member(String id);

    @Select("SELECT id FROM xj_account WHERE id = #{id} FOR UPDATE")
    String lockUser(String id);

    @Insert("""
            INSERT INTO xj_vip_member (account_id, trial_at, expires_at)
            VALUES (#{id}, #{trial}, #{expiry}) AS n ON DUPLICATE KEY UPDATE
                trial_at = COALESCE(xj_vip_member.trial_at, n.trial_at), expires_at = n.expires_at
            """)
    void setExpiry(String id, LocalDateTime trial, LocalDateTime expiry);

    @Insert("""
            INSERT INTO xj_vip_record (account_id, order_no, action, occurred_at, valid_until)
            VALUES (#{id}, #{orderNo}, #{action}, #{now}, #{expiry})
            """)
    void addRecord(String id, String orderNo, String action, LocalDateTime now, LocalDateTime expiry);

    @Insert("""
            INSERT INTO xj_vip_order (order_no, account_id, request_id, plan_code, title,
                                      months, amount_fen, product_id, environment, state, created_at)
            VALUES (#{number}, #{id}, #{key}, #{plan.code}, #{plan.title}, #{plan.months}, #{plan.priceFen},
                    #{plan.productId}, #{environment}, 'PENDING', #{now})
            """)
    void insertOrder(String number, String id, String key, Plan plan, int environment, LocalDateTime now);

    @Select(ORDER + " WHERE account_id = #{id} AND request_id = #{key}")
    Order findRequest(String id, String key);

    @Select(ORDER + " WHERE account_id = #{id} AND order_no = #{number}")
    Order order(String id, String number);

    @Select(ORDER + " WHERE order_no = #{number}")
    Order notifiedOrder(String number);

    @Select("""
            SELECT wx_refund_id, merchant_refund_id, order_no, trade_no, refund_fen FROM xj_vip_refund
            WHERE wx_refund_id = #{wxRefundId} OR merchant_refund_id = #{merchantRefundId}
            """)
    List<Refund> refunds(Refund row);

    @Insert("""
            INSERT INTO xj_vip_refund (wx_refund_id, merchant_refund_id, order_no, trade_no, refund_fen)
            VALUES (#{wxRefundId}, #{merchantRefundId}, #{orderNo}, #{tradeNo}, #{refundFen})
            """)
    void addRefund(Refund row);

    @Select("""
            SELECT COALESCE(SUM(refund_fen), 0) FROM xj_vip_refund
            WHERE order_no = #{number} AND trade_no = #{trade}
            """)
    long refundedFen(String number, String trade);

    @Update("UPDATE xj_vip_order SET checked_at = NULL WHERE order_no = #{number} AND state IN ('PENDING', 'PAID')")
    void requestCheck(String number);

    @Select(ORDER + " WHERE account_id = #{id} ORDER BY created_at DESC, order_no DESC LIMIT 100")
    List<Order> orders(String id);

    @Update("""
            UPDATE xj_vip_order SET state = #{state}, trade_no = COALESCE(trade_no, #{trade}),
                paid_at = CASE WHEN #{state} = 'PAID' THEN COALESCE(paid_at, CURRENT_TIMESTAMP(3)) ELSE paid_at END,
                checked_at = CURRENT_TIMESTAMP(3)
            WHERE order_no = #{number}
            """)
    void transition(String number, String state, String trade);

    @Update("UPDATE xj_vip_order SET delivered = 1 WHERE order_no = #{number} AND state = 'PAID'")
    void delivered(String number);

    @Select("SELECT IF(trial_enabled,trial_days,0) FROM xj_app_setting WHERE id=1")
    int trialDays();

    @Select("""
            SELECT r.action,r.occurred_at,r.valid_until,o.months FROM xj_vip_record r
              LEFT JOIN xj_vip_order o ON o.order_no=r.order_no
            WHERE r.account_id=#{id} AND (r.action='TRIAL'
                OR (r.action='PURCHASE' AND o.state='PAID')) ORDER BY r.id
            """)
    List<Event> entitlementEvents(String id);

    @Update("UPDATE xj_vip_order SET delivered=1,shipped_at=UTC_TIMESTAMP(3) WHERE order_no=#{number} AND state='PAID'")
    void reported(String number);

    // 只查询当前微信环境。新订单和未发货单优先，超过一天的待付单降低核对频率。
    String DUE = """
            WHERE environment = #{environment} AND state IN ('PENDING', 'PAID') AND (
                checked_at IS NULL OR
                (checked_at < CURRENT_TIMESTAMP(3) - INTERVAL 5 MINUTE AND
                    ((state = 'PENDING' AND created_at > CURRENT_TIMESTAMP(3) - INTERVAL 1 DAY)
                     OR (state = 'PAID' AND delivered = 0))) OR
                checked_at < CURRENT_TIMESTAMP(3) - INTERVAL 1 DAY
            )
            """;

    @Select(ORDER + DUE + " ORDER BY checked_at, created_at LIMIT 30")
    List<Order> pending(int environment);

    // 只允许一个调度进程领取本轮任务。异常退出后仍能按原有核对周期重试。
    @Update("UPDATE xj_vip_order SET checked_at = CURRENT_TIMESTAMP(3) " + DUE + " AND order_no = #{number}")
    int claim(int environment, String number);

    @Update("UPDATE xj_vip_order SET checked_at = CURRENT_TIMESTAMP(3) WHERE order_no = #{number}")
    void checked(String number);
}
