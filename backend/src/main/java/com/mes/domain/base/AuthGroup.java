package com.mes.domain.base;

import java.time.LocalDateTime;

/**
 * 기준정보 > 사용자권한 — 권한 그룹 (base_auth_group) 1건.
 * 사용자는 한 그룹에만 속하고, 권한은 그룹의 메뉴별 등록·조회·수정·삭제(base_auth_group_menu)로 정한다.
 */
public class AuthGroup {

    private Long groupId;
    private String groupName;
    private String description;
    private String useYn;
    /** 조회 전용 — 이 그룹에 속한 사용자 수 */
    private Integer memberCount;
    private LocalDateTime regDt;
    private LocalDateTime updDt;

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

    public String getDescription() {
        return description;
    }

    public void setDescription(String description) {
        this.description = description;
    }

    public String getUseYn() {
        return useYn;
    }

    public void setUseYn(String useYn) {
        this.useYn = useYn;
    }

    public Integer getMemberCount() {
        return memberCount;
    }

    public void setMemberCount(Integer memberCount) {
        this.memberCount = memberCount;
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
}
