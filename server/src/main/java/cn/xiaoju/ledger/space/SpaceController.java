package cn.xiaoju.ledger.space;

import cn.xiaoju.ledger.api.ApiAccess;
import cn.xiaoju.ledger.book.LedgerService;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping("/api/v1/books")
public class SpaceController {
    private final SpaceService spaces;
    private final HistoryService history;

    public SpaceController(SpaceService spaces, HistoryService history) {
        this.spaces = spaces;
        this.history = history;
    }

    public record Title(String title) {}

    @GetMapping
    List<SpaceService.Item> list(@RequestAttribute(ApiAccess.ACCOUNT) String account) {
        return spaces.list(account);
    }

    @PostMapping
    SpaceService.Item create(@RequestAttribute(ApiAccess.ACCOUNT) String account, @RequestBody SpaceService.Form input) {
        return spaces.create(account, input);
    }

    @GetMapping("/trash")
    List<SpaceService.Recycled> trash(@RequestAttribute(ApiAccess.ACCOUNT) String account) {
        return spaces.recycled(account);
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void recycle(@RequestAttribute(ApiAccess.ACCOUNT) String account, @PathVariable String id,
                 @RequestParam(defaultValue = "0") long generation) {
        spaces.recycle(account, id, generation);
    }

    @PostMapping("/{id}/restore")
    SpaceService.Item restore(@RequestAttribute(ApiAccess.ACCOUNT) String account, @PathVariable String id,
                              @RequestParam(defaultValue = "0") long generation) {
        return spaces.restore(account, id, generation);
    }

    /** 让停留在账单详情或表单的设备也能核对权限，无需下载账本。 */
    @GetMapping("/{id}/access")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void access(@RequestAttribute(ApiAccess.ACCOUNT) String account, @PathVariable String id,
                @RequestParam(defaultValue = "0") long generation) {
        spaces.access(account, id, false, generation);
    }

    @PutMapping("/{id}")
    SpaceService.Item rename(@RequestAttribute(ApiAccess.ACCOUNT) String account, @PathVariable String id,
                              @RequestBody Title input,
                             @RequestParam(defaultValue = "0") long generation) {
        return spaces.rename(account, id, input.title(), generation);
    }

    @GetMapping("/{id}/members")
    List<SpaceMapper.Participant> members(@RequestAttribute(ApiAccess.ACCOUNT) String account, @PathVariable String id,
                                          @RequestParam(defaultValue = "0") long generation) {
        return spaces.members(account, id, generation);
    }

    @DeleteMapping("/{id}/members/{user}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void remove(@RequestAttribute(ApiAccess.ACCOUNT) String account, @PathVariable String id, @PathVariable String user,
                @RequestParam(defaultValue = "0") long generation) {
        spaces.remove(account, id, user, generation);
    }

    @PostMapping("/{id}/invite")
    SpaceService.Invitation invite(@RequestAttribute(ApiAccess.ACCOUNT) String account, @PathVariable String id,
                                   @RequestParam(defaultValue = "0") long generation) {
        return spaces.invite(account, id, generation);
    }

    @DeleteMapping("/{id}/invite")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void cancel(@RequestAttribute(ApiAccess.ACCOUNT) String account, @PathVariable String id,
                @RequestParam(defaultValue = "0") long generation) {
        spaces.cancel(account, id, generation);
    }

    @PostMapping("/join")
    SpaceService.Item accept(@RequestAttribute(ApiAccess.ACCOUNT) String account, @RequestBody SpaceService.Join request) {
        return spaces.accept(account, request);
    }

    @GetMapping("/{id}/history")
    List<HistoryService.Version> history(@RequestAttribute(ApiAccess.ACCOUNT) String account, @PathVariable String id,
                                         @RequestParam(defaultValue = "0") long generation) {
        return history.list(account, id, generation);
    }

    @PostMapping("/{id}/history")
    List<HistoryService.Version> save(@RequestAttribute(ApiAccess.ACCOUNT) String account, @PathVariable String id,
                                      @RequestParam(defaultValue = "0") long generation) {
        return history.capture(account, id, generation);
    }

    @GetMapping("/{id}/history/{checkpoint}")
    LedgerService.Snapshot download(@RequestAttribute(ApiAccess.ACCOUNT) String account, @PathVariable String id,
                                    @PathVariable String checkpoint,
                                    @RequestParam(defaultValue = "0") long generation) {
        return history.read(account, id, checkpoint, generation);
    }
}
