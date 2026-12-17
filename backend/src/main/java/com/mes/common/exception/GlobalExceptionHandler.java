package com.mes.common.exception;

import jakarta.servlet.http.HttpServletRequest;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.jdbc.CannotGetJdbcConnectionException;
import org.springframework.web.HttpMediaTypeNotSupportedException;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.multipart.MaxUploadSizeExceededException;
import org.springframework.web.multipart.support.MissingServletRequestPartException;
import org.springframework.web.servlet.NoHandlerFoundException;
import org.springframework.web.servlet.resource.NoResourceFoundException;

import com.mes.common.error.ErrorResponder;
import com.mes.common.response.ApiResponse;

/**
 * 컨트롤러에서 난 예외를 응답으로 바꾼다.
 *
 * <ul>
 *   <li>업무 오류(BusinessException) · 중복/참조 오류는 지금까지처럼 400 JSON — 화면이 메시지를 그대로 보여 준다(기록 안 함).</li>
 *   <li>그 밖의 오류(없는 주소 404 · 허용 안 된 메서드 405 · 깨진 요청 400 · 파일 용량 초과 413 · DB 연결 불가 503 · 서버 내부 오류 500)는
 *       바른 상태 코드로 응답하고 base_error_log에 기록한다. 주소창으로 직접 열면 JSON 대신 오류 화면(HTML)이 나간다.</li>
 *   <li>예전에는 위 오류들이 전부 500으로 나갔다(없는 주소도 500).</li>
 * </ul>
 */
@RestControllerAdvice
public class GlobalExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(GlobalExceptionHandler.class);

    private final ErrorResponder responder;

    public GlobalExceptionHandler(ErrorResponder responder) {
        this.responder = responder;
    }

    @ExceptionHandler(BusinessException.class)
    public ResponseEntity<ApiResponse<Void>> handleBusinessException(BusinessException e) {
        log.warn("BusinessException: {}", e.getMessage());
        return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                .body(ApiResponse.error(e.getErrorCode().getCode(), e.getMessage()));
    }

    @ExceptionHandler(DataIntegrityViolationException.class)
    public ResponseEntity<ApiResponse<Void>> handleDataIntegrityViolation(DataIntegrityViolationException e) {
        log.warn("DataIntegrityViolationException: {}", e.getMessage());
        return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                .body(ApiResponse.error("COMMON_409", "이미 존재하거나 참조 중인 데이터입니다."));
    }

    @ExceptionHandler({ NoResourceFoundException.class, NoHandlerFoundException.class })
    public ResponseEntity<Object> handleNotFound(Exception e, HttpServletRequest req) {
        log.warn("404 {} {}", req.getMethod(), req.getRequestURI());
        return responder.entity(req, HttpStatus.NOT_FOUND, "COMMON_404", "요청한 주소를 찾을 수 없습니다.", "404 " + e.getClass().getSimpleName());
    }

    @ExceptionHandler(HttpRequestMethodNotSupportedException.class)
    public ResponseEntity<Object> handleMethodNotAllowed(HttpRequestMethodNotSupportedException e, HttpServletRequest req) {
        log.warn("405 {} {}", req.getMethod(), req.getRequestURI());
        return responder.entity(req, HttpStatus.METHOD_NOT_ALLOWED, "COMMON_405", "허용되지 않는 요청 방식입니다.", "405 " + e.getMethod());
    }

    @ExceptionHandler(HttpMediaTypeNotSupportedException.class)
    public ResponseEntity<Object> handleUnsupportedMedia(HttpMediaTypeNotSupportedException e, HttpServletRequest req) {
        log.warn("415 {} {}", req.getMethod(), req.getRequestURI());
        return responder.entity(req, HttpStatus.UNSUPPORTED_MEDIA_TYPE, "COMMON_415", "지원하지 않는 요청 형식입니다.", "415");
    }

    @ExceptionHandler({ HttpMessageNotReadableException.class, MissingServletRequestParameterException.class,
            MethodArgumentTypeMismatchException.class, MissingServletRequestPartException.class })
    public ResponseEntity<Object> handleBadRequest(Exception e, HttpServletRequest req) {
        log.warn("400 {} {} — {}", req.getMethod(), req.getRequestURI(), e.getClass().getSimpleName());
        return responder.entity(req, HttpStatus.BAD_REQUEST, "COMMON_400", "요청 형식이 올바르지 않습니다.", "400 " + e.getClass().getSimpleName());
    }

    @ExceptionHandler(MaxUploadSizeExceededException.class)
    public ResponseEntity<Object> handleTooLarge(MaxUploadSizeExceededException e, HttpServletRequest req) {
        log.warn("413 {} {}", req.getMethod(), req.getRequestURI());
        return responder.entity(req, HttpStatus.PAYLOAD_TOO_LARGE, "COMMON_413", "업로드한 파일이 너무 큽니다.", "413");
    }

    @ExceptionHandler(CannotGetJdbcConnectionException.class)
    public ResponseEntity<Object> handleDbDown(CannotGetJdbcConnectionException e, HttpServletRequest req) {
        log.error("DB 연결 실패 {} {}", req.getMethod(), req.getRequestURI(), e);
        return responder.entity(req, HttpStatus.SERVICE_UNAVAILABLE, "COMMON_503",
                "서비스를 일시적으로 이용할 수 없습니다. 잠시 후 다시 시도해주세요.", "503 DB 연결 실패");
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<Object> handleException(Exception e, HttpServletRequest req) {
        log.error("Unhandled exception", e);
        String msg = e.getMessage() == null ? "" : e.getMessage().replaceAll("\\s+", " ");
        return responder.entity(req, HttpStatus.INTERNAL_SERVER_ERROR, ErrorCode.INTERNAL_SERVER_ERROR.getCode(),
                ErrorCode.INTERNAL_SERVER_ERROR.getMessage(),
                "500 " + e.getClass().getSimpleName() + (msg.isEmpty() ? "" : ": " + (msg.length() > 300 ? msg.substring(0, 300) : msg)));
    }
}
