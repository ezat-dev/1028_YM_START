package com.mes.domain.base;

import java.time.LocalDate;
import java.time.LocalDateTime;

/**
 * 기준정보 > 설비관리 — 호기(base_equipment) 아래 하위 설비 1건 (base_equipment_unit).
 *
 * <p>전세척 · 소입로 n존 · 유조 · 유절 · 중간세척 · 소려로 n존 · 방청처럼 한 호기를 이루는 설비.</p>
 */
public class EquipmentUnit {

    private Long unitId;
    private Long equipId;
    private String unitName;
    private String unitType;
    private Integer zoneNo;
    private Integer sortOrder;
    private String unitStatus;
    private String maker;
    private String modelName;
    private LocalDate installDate;
    private String useYn;
    private String remark;
    private String regUserName;
    private String updUserName;
    private LocalDateTime regDt;
    private LocalDateTime updDt;

    public Long getUnitId() { return unitId; }
    public void setUnitId(Long unitId) { this.unitId = unitId; }
    public Long getEquipId() { return equipId; }
    public void setEquipId(Long equipId) { this.equipId = equipId; }
    public String getUnitName() { return unitName; }
    public void setUnitName(String unitName) { this.unitName = unitName; }
    public String getUnitType() { return unitType; }
    public void setUnitType(String unitType) { this.unitType = unitType; }
    public Integer getZoneNo() { return zoneNo; }
    public void setZoneNo(Integer zoneNo) { this.zoneNo = zoneNo; }
    public Integer getSortOrder() { return sortOrder; }
    public void setSortOrder(Integer sortOrder) { this.sortOrder = sortOrder; }
    public String getUnitStatus() { return unitStatus; }
    public void setUnitStatus(String unitStatus) { this.unitStatus = unitStatus; }
    public String getMaker() { return maker; }
    public void setMaker(String maker) { this.maker = maker; }
    public String getModelName() { return modelName; }
    public void setModelName(String modelName) { this.modelName = modelName; }
    public LocalDate getInstallDate() { return installDate; }
    public void setInstallDate(LocalDate installDate) { this.installDate = installDate; }
    public String getUseYn() { return useYn; }
    public void setUseYn(String useYn) { this.useYn = useYn; }
    public String getRemark() { return remark; }
    public void setRemark(String remark) { this.remark = remark; }
    public String getRegUserName() { return regUserName; }
    public void setRegUserName(String regUserName) { this.regUserName = regUserName; }
    public String getUpdUserName() { return updUserName; }
    public void setUpdUserName(String updUserName) { this.updUserName = updUserName; }
    public LocalDateTime getRegDt() { return regDt; }
    public void setRegDt(LocalDateTime regDt) { this.regDt = regDt; }
    public LocalDateTime getUpdDt() { return updDt; }
    public void setUpdDt(LocalDateTime updDt) { this.updDt = updDt; }
}
