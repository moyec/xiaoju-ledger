package cn.xiaoju.ledger.reminder;

import cn.xiaoju.ledger.api.ApiAccess;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/reminder")
public class ReminderController {
    private final ReminderService reminders;

    public ReminderController(ReminderService reminders) {
        this.reminders = reminders;
    }

    @GetMapping
    ReminderService.Status read(@RequestAttribute(ApiAccess.ACCOUNT) String id) {
        return reminders.read(id);
    }

    @PostMapping
    ReminderService.Status schedule(@RequestAttribute(ApiAccess.ACCOUNT) String id,
                                    @RequestBody ReminderService.Request request) {
        return reminders.schedule(id, request);
    }

    @DeleteMapping
    ReminderService.Status cancel(@RequestAttribute(ApiAccess.ACCOUNT) String id) {
        return reminders.cancel(id);
    }
}
