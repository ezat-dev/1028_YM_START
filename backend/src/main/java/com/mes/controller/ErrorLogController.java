package com.mes.controller;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

import jakarta.servlet.http.HttpServletRequest;

import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import com.mes.common.error.ErrorLogService;
import com.mes.common.exception.BusinessException;
import com.mes.common.exception.ErrorCode;
import com.mes.common.response.ApiResponse;

/**
 * 화면(브라우저)이 직접 알아챈 오류를 서버에 남긴다 — 없는 화면 주소(404), 화면 그리기 실패(500) 등.
 * 서버가 직접 본 오류(401 · API 404 · 500 …)는 서버가 알아서 기록하므로 여기로 오지 않는다.
 *
 * <p>로그인 정보가 이미 없어진 화면도 보고할 수 있어야 해서 로그인 검사에서 열어 둔 경로다. 대신 허용 코드 · 길이 · IP당 분당 횟수를 제한한다.
 * 보낸 사람의 IP · 로그인한 사용자 ID(유효한 토큰이 있을 때만)는 서버가 요청에서 직접 채운다 — 화면이 보낸 값을 믿지 않는다.</p>
 */
@RestController
@RequestMapping("/api/base/errorLog")
public class ErrorLogController {

    private static final Set<Integer> ALLOWED = Set.of(403, 404, 500, 503);

    private final ErrorLogService logs;

    public ErrorLogController(ErrorLogService logs) {
        this.logs = logs;
    }

    public static class Report {
        private int code;
        private String url;
        private String query;
        private String message;

        public int getCode() { return code; }
        public void setCode(int code) { this.code = code; }
        public String getUrl() { return url; }
        public void setUrl(String url) { this.url = url; }
        public String getQuery() { return query; }
        public void setQuery(String query) { this.query = query; }
        public String getMessage() { return message; }
        public void setMessage(String message) { this.message = message; }
    }

    @PostMapping
    public ApiResponse<Map<String, Object>> report(@RequestBody Report r, HttpServletRequest req) {
        if (!ALLOWED.contains(r.getCode())) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "기록할 수 없는 오류 번호입니다.");
        }
        Long id = logs.logClient(req, r.getCode(), r.getUrl(), r.getQuery(), r.getMessage());
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("errorId", id);
        return ApiResponse.success(data);
    }
}
