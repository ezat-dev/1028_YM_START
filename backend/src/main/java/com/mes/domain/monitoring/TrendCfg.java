package com.mes.domain.monitoring;

/**
 * 모니터링 > TREND 설비별 화면 설정 (ez_scada.tb_trend_cfg) 1건.
 * 펜 색 · Y축 배정 · Y축(1~3) · X축 설정을 JSON 한 덩어리로 둔다(형식은 프론트 TrendSettingModal 주석).
 * 펜 이름은 여기 두지 않고 tb_temp_tag.trend_name을 바로 고친다(예시 펜만 JSON의 names).
 */
public class TrendCfg {

    private String equipId;
    private String cfgJson;
    private String updUser;
    private String updDt;

    public String getEquipId() { return equipId; }
    public void setEquipId(String equipId) { this.equipId = equipId; }
    public String getCfgJson() { return cfgJson; }
    public void setCfgJson(String cfgJson) { this.cfgJson = cfgJson; }
    public String getUpdUser() { return updUser; }
    public void setUpdUser(String updUser) { this.updUser = updUser; }
    public String getUpdDt() { return updDt; }
    public void setUpdDt(String updDt) { this.updDt = updDt; }
}
