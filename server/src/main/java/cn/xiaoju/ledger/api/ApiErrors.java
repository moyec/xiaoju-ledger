package cn.xiaoju.ledger.api;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.ErrorResponse;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

@RestControllerAdvice
public class ApiErrors {
    private static final Logger LOG = LoggerFactory.getLogger(ApiErrors.class);

    record ErrorBody(String code, String message) {}

    @ExceptionHandler(ApiException.class)
    ResponseEntity<ErrorBody> handle(ApiException exception) {
        return ResponseEntity.status(exception.status())
                .body(new ErrorBody(exception.code(), exception.getMessage()));
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    ResponseEntity<ErrorBody> unreadable() {
        return handle(ApiException.invalid("请求格式有误，请检查字段类型和完整性"));
    }

    @ExceptionHandler(Exception.class)
    ResponseEntity<ErrorBody> unexpected(Exception exception) {
        if (exception instanceof ErrorResponse webError) {
            return ResponseEntity.status(webError.getStatusCode())
                    .body(new ErrorBody("HTTP_ERROR", "请检查接口地址、请求方法和内容类型"));
        }
        // 数据库报错或微信请求的异常文本可能包含个人数据或密钥。
        LOG.error("请求处理失败，异常类型 {}", exception.getClass().getName());
        return ResponseEntity.internalServerError()
                .body(new ErrorBody("INTERNAL_ERROR", "服务暂时不可用，请稍后重试"));
    }
}
