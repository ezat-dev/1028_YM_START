package com.mes.domain.base;

import java.time.LocalDateTime;

/**
 * 기준정보 > 사용자관리 (base_user) 1건.
 */
public class User {

    private Long userId;
    private String loginId;
    private String password;
    private String userName;
    private String deptName;
    private String phone;
    private String email;
    private String useYn;
    /** 권한 그룹 — 한 사용자는 한 그룹에만 속한다. 저장 때 0을 보내면 '그룹 없음' */
    private Long groupId;
    /** 조회 전용 — 권한 그룹 이름 */
    private String groupName;
    /** 저장 전용(서비스가 채움) — true면 group_id를 NULL로 비운다 */
    private boolean clearGroup;
    private LocalDateTime regDt;
    private LocalDateTime updDt;
    /** 로그인 응답에만 담긴다(DB 컬럼 아님) — 이후 모든 API 요청의 출입증. 평소 조회에서는 null이라 JSON에 안 나온다. */
    @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
    private String token;

    public Long getUserId() {
        return userId;
    }

    public void setUserId(Long userId) {
        this.userId = userId;
    }

    public String getLoginId() {
        return loginId;
    }

    public void setLoginId(String loginId) {
        this.loginId = loginId;
    }

    public String getPassword() {
        return password;
    }

    public void setPassword(String password) {
        this.password = password;
    }

    public String getUserName() {
        return userName;
    }

    public void setUserName(String userName) {
        this.userName = userName;
    }

    public String getDeptName() {
        return deptName;
    }

    public void setDeptName(String deptName) {
        this.deptName = deptName;
    }

    public String getPhone() {
        return phone;
    }

    public void setPhone(String phone) {
        this.phone = phone;
    }

    public String getEmail() {
        return email;
    }

    public void setEmail(String email) {
        this.email = email;
    }

    public String getUseYn() {
        return useYn;
    }

    public void setUseYn(String useYn) {
        this.useYn = useYn;
    }

    public LocalDateTime getRegDt() {
        return regDt;
    }

    public void setRegDt(LocalDateTime regDt) {
        this.regDt = regDt;
    }

    public LocalDateTime getUpdDt() {
        return updDt;
    }

    public void setUpdDt(LocalDateTime updDt) {
        this.updDt = updDt;
    }

    public Long getGroupId() {
        return groupId;
    }

    public void setGroupId(Long groupId) {
        this.groupId = groupId;
    }

    public String getGroupName() {
        return groupName;
    }

    public void setGroupName(String groupName) {
        this.groupName = groupName;
    }

    public String getToken() {
        return token;
    }

    public void setToken(String token) {
        this.token = token;
    }

    public boolean isClearGroup() {
        return clearGroup;
    }

    public void setClearGroup(boolean clearGroup) {
        this.clearGroup = clearGroup;
    }
}
