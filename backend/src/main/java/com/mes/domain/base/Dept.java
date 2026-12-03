package com.mes.domain.base;

/**
 * 기준정보 > 사용자관리 — 부서 (base_dept) 1건.
 * 사용자의 부서는 base_user.dept_name(글자)에 두고, 이 표는 고를 수 있는 부서 목록이다.
 */
public class Dept {

    private Long deptId;
    private String deptName;
    private Integer sortOrder;
    private String useYn;
    /** 조회 전용 — 이 부서 이름을 쓰는 사용자 수 */
    private Integer userCount;

    public Long getDeptId() {
        return deptId;
    }

    public void setDeptId(Long deptId) {
        this.deptId = deptId;
    }

    public String getDeptName() {
        return deptName;
    }

    public void setDeptName(String deptName) {
        this.deptName = deptName;
    }

    public Integer getSortOrder() {
        return sortOrder;
    }

    public void setSortOrder(Integer sortOrder) {
        this.sortOrder = sortOrder;
    }

    public String getUseYn() {
        return useYn;
    }

    public void setUseYn(String useYn) {
        this.useYn = useYn;
    }

    public Integer getUserCount() {
        return userCount;
    }

    public void setUserCount(Integer userCount) {
        this.userCount = userCount;
    }
}
