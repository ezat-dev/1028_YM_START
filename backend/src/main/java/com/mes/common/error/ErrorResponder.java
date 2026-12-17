package com.mes.common.error;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Component;

import com.fasterxml.jackson.databind.ObjectMapper;

/**
 * 오류 응답을 한 곳에서 만든다 — ① base_error_log에 기록(접수번호 발급) ② 응답 만들기.
 * 응답은 요청한 쪽에 맞춘다: 주소창 · iframe처럼 HTML을 받겠다는 요청(Accept: text/html)에는 오류 화면(HTML),
 * 화면이 부르는 API(axios)와 이미지 요청에는 JSON({success:false, code, message, data:{errorId}}).
 */
@Component
public class ErrorResponder {

    private final ObjectMapper objectMapper;
    private final ErrorLogService logs;
    private final ErrorPageHtml pages;

    public ErrorResponder(ObjectMapper objectMapper, ErrorLogService logs, ErrorPageHtml pages) {
        this.objectMapper = objectMapper;
        this.logs = logs;
        this.pages = pages;
    }

    static boolean wantsHtml(HttpServletRequest req) {
        String accept = req.getHeader("Accept");
        return accept != null && accept.contains("text/html");
    }

    private Map<String, Object> json(String code, String message, Long errorId) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("success", false);
        body.put("code", code);
        body.put("message", message);
        body.put("data", errorId == null ? null : Map.of("errorId", errorId));
        return body;
    }

    /** 필터처럼 컨트롤러 밖에서 응답을 직접 써야 할 때. detail은 기록에만 남고 응답에는 나가지 않는다. */
    public void write(HttpServletRequest req, HttpServletResponse res, HttpStatus status, String code, String message,
                      String detail) throws IOException {
        Long id = logs.logServer(req, status.value(), detail != null ? detail : message);
        res.setStatus(status.value());
        if (status == HttpStatus.UNAUTHORIZED) {
            res.setHeader("WWW-Authenticate", "Bearer");
        }
        if (wantsHtml(req)) {
            res.setContentType("text/html;charset=UTF-8");
            res.getOutputStream().write(pages.render(req, status.value(), message, id).getBytes(StandardCharsets.UTF_8));
        } else {
            res.setContentType("application/json;charset=UTF-8");
            objectMapper.writeValue(res.getWriter(), json(code, message, id));
        }
    }

    /** 컨트롤러 예외 처리기(GlobalExceptionHandler)용 */
    public ResponseEntity<Object> entity(HttpServletRequest req, HttpStatus status, String code, String message, String detail) {
        Long id = logs.logServer(req, status.value(), detail != null ? detail : message);
        if (wantsHtml(req)) {
            return ResponseEntity.status(status).contentType(new MediaType("text", "html", StandardCharsets.UTF_8))
                    .body(pages.render(req, status.value(), message, id));
        }
        return ResponseEntity.status(status).contentType(MediaType.APPLICATION_JSON).body(json(code, message, id));
    }
}
