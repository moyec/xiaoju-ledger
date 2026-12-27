package cn.xiaoju.ledger.api;

import cn.xiaoju.ledger.auth.SessionService;
import cn.xiaoju.ledger.merchant.MerchantNoticeController;
import org.springframework.web.method.HandlerMethod;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

@Component
public class ApiAccess implements WebMvcConfigurer, HandlerInterceptor {
    public static final String ACCOUNT = "currentAccount";
    private static final long MAX_BYTES = 8L * 1024 * 1024;
    private final SessionService sessions;

    public ApiAccess(SessionService sessions) {
        this.sessions = sessions;
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(this).addPathPatterns("/api/v1/**");
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
        // 微信推送使用独立验签。只放行确实匹配该控制器的请求，关闭开关时没有匿名入口。
        if (handler instanceof HandlerMethod target && target.getBeanType() == MerchantNoticeController.class
                && "POST".equals(request.getMethod())) {
            return true;
        }
        boolean login = "POST".equals(request.getMethod())
                && request.getRequestURI().equals(request.getContextPath() + "/api/v1/auth/wechat");
        boolean publicPlans = "GET".equals(request.getMethod())
                && request.getRequestURI().equals(request.getContextPath() + "/api/v1/vip/plans");
        if (!login && !publicPlans) {
            // 账本归属只从服务端验证过的会话取得，客户端无法指定目标账户。
            String accountId = sessions.requireAccount(request.getHeader(HttpHeaders.AUTHORIZATION));
            request.setAttribute(ACCOUNT, accountId);
        }
        if (login || "POST".equals(request.getMethod()) || "PUT".equals(request.getMethod())) {
            long length = request.getContentLengthLong();
            if (length < 0) {
                throw new ApiException(HttpStatus.LENGTH_REQUIRED, "LENGTH_REQUIRED", "请求需要提供长度");
            }
            if (length > ("PUT".equals(request.getMethod()) ? MAX_BYTES : 4096)) {
                throw new ApiException(HttpStatus.CONTENT_TOO_LARGE, "TOO_LARGE", "请求内容过大，请检查账本大小");
            }
        }
        return true;
    }
}
