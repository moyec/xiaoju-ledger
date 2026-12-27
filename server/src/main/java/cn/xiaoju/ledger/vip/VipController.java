package cn.xiaoju.ledger.vip;

import cn.xiaoju.ledger.api.ApiAccess;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping("/api/v1/vip")
public class VipController {
    private final Membership members;
    private final OrderService orders;

    public VipController(Membership members, OrderService orders) {
        this.members = members;
        this.orders = orders;
    }

    @GetMapping("/plans")
    OrderService.Catalog plans() {
        return orders.plans();
    }

    @GetMapping
    Membership.Status status(@RequestAttribute(ApiAccess.ACCOUNT) String account) {
        return members.status(account);
    }

    @PostMapping("/trial")
    Membership.Status trial(@RequestAttribute(ApiAccess.ACCOUNT) String account) {
        return members.trial(account);
    }

    @GetMapping("/orders")
    List<OrderService.Item> history(@RequestAttribute(ApiAccess.ACCOUNT) String account) {
        return orders.orders(account);
    }

    @PostMapping("/orders")
    OrderService.Checkout create(@RequestAttribute(ApiAccess.ACCOUNT) String account,
                                 @RequestBody OrderService.Purchase purchase) {
        return orders.create(account, purchase);
    }

    @PostMapping("/orders/{number}/confirm")
    OrderService.Item confirm(@RequestAttribute(ApiAccess.ACCOUNT) String account, @PathVariable String number) {
        return orders.confirm(account, number);
    }
}
