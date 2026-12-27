package cn.xiaoju.ledger.feedback;

import cn.xiaoju.ledger.api.ApiAccess;
import org.springframework.web.bind.annotation.*;

/** 反馈属于当前登录账户。提交人取自会话，不接受客户端指定账户。 */
@RestController
@RequestMapping("/api/v1/feedback")
public class FeedbackController {
    private final FeedbackService feedback;

    public FeedbackController(FeedbackService feedback) {
        this.feedback = feedback;
    }

    @PostMapping
    FeedbackService.Item submit(@RequestAttribute(ApiAccess.ACCOUNT) String account,
                                @RequestBody FeedbackService.Form form) {
        return feedback.submit(account, form);
    }

    @GetMapping
    Object mine(@RequestAttribute(ApiAccess.ACCOUNT) String account,
                @RequestParam(defaultValue = "0") long before,
                @RequestParam(defaultValue = "false") boolean recent) {
        return recent ? feedback.recent(account, before) : feedback.mine(account, before);
    }

    @GetMapping("/{id}/messages")
    FeedbackService.Conversation history(@RequestAttribute(ApiAccess.ACCOUNT) String account, @PathVariable long id,
                                         @RequestParam(defaultValue = "0") long before) {
        return feedback.conversation(account, id, before);
    }

    @PostMapping("/{id}/messages")
    FeedbackService.Item follow(@RequestAttribute(ApiAccess.ACCOUNT) String account, @PathVariable long id,
                                @RequestBody FeedbackService.Post post) {
        return feedback.follow(account, id, post);
    }

    @PostMapping("/{id}/read")
    java.util.Map<String, Boolean> read(@RequestAttribute(ApiAccess.ACCOUNT) String account, @PathVariable long id,
                                      @RequestBody FeedbackService.Read read) {
        feedback.read(account, id, read.messageId());
        return java.util.Map.of("read", true);
    }
}
