package com.mes.controller;

import jakarta.servlet.http.HttpServletRequest;

import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import com.mes.common.exception.BusinessException;
import com.mes.common.exception.ErrorCode;
import com.mes.common.response.ApiResponse;
import com.mes.dao.InquiryDao;
import com.mes.domain.base.Inquiry;

/**
 * 로그인 화면 > 요청 · 문의 — 로그인 전에도 보낼 수 있다. 저장만 하고, 확인은 base_inquiry 테이블에서 직접 한다.
 */
@RestController
@RequestMapping("/api/base/inquiry")
public class InquiryController {

    private static final int MAX_CONTENT = 2000;

    private final InquiryDao inquiryDao;

    public InquiryController(InquiryDao inquiryDao) {
        this.inquiryDao = inquiryDao;
    }

    @PostMapping
    public ApiResponse<Long> create(@RequestBody Inquiry request, HttpServletRequest servletRequest) {
        String content = request.getContent() == null ? "" : request.getContent().trim();
        if (content.isEmpty()) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "내용을 입력해주세요.");
        }
        if (content.length() > MAX_CONTENT) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "내용은 " + MAX_CONTENT + "자까지 쓸 수 있습니다.");
        }
        String page = request.getPageName() == null || request.getPageName().isBlank() ? "기타" : request.getPageName().trim();
        String loginId = request.getLoginId() == null || request.getLoginId().isBlank() ? null : request.getLoginId().trim();

        Inquiry row = new Inquiry();
        row.setPageName(page.length() > 100 ? page.substring(0, 100) : page);
        row.setContent(content);
        row.setLoginId(loginId != null && loginId.length() > 50 ? loginId.substring(0, 50) : loginId);
        row.setClientIp(servletRequest.getRemoteAddr());
        inquiryDao.insert(row);
        return ApiResponse.success(row.getInquiryId());
    }
}
