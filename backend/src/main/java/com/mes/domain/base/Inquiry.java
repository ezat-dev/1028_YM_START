package com.mes.domain.base;

/**
 * 로그인 화면 > 요청 · 문의 (base_inquiry) 1건. 관련 페이지 · 내용만 받는다.
 */
public class Inquiry {

    private Long inquiryId;
    private String pageName;
    private String content;
    private String loginId;
    private String clientIp;

    public Long getInquiryId() { return inquiryId; }
    public void setInquiryId(Long inquiryId) { this.inquiryId = inquiryId; }
    public String getPageName() { return pageName; }
    public void setPageName(String pageName) { this.pageName = pageName; }
    public String getContent() { return content; }
    public void setContent(String content) { this.content = content; }
    public String getLoginId() { return loginId; }
    public void setLoginId(String loginId) { this.loginId = loginId; }
    public String getClientIp() { return clientIp; }
    public void setClientIp(String clientIp) { this.clientIp = clientIp; }
}
