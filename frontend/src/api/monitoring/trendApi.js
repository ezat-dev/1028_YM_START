import axiosInstance from '../axiosInstance';

// 모니터링 > TREND — 태그 목록은 트렌드 설정(trendSettingsApi)과 같은 실데이터를 공유한다.
export function getTags() {
  return axiosInstance.get('/api/monitoring/trendSettings').then(res => res.data);
}

export function getSnapshotRange(from, to) {
  return axiosInstance.get('/api/monitoring/trend/snapshotRange', { params: { from, to } }).then(res => res.data);
}

export function getMemos(from, to) {
  return axiosInstance.get('/api/monitoring/trend/memos', { params: { from, to } }).then(res => res.data);
}

export function createMemo(memo) {
  return axiosInstance.post('/api/monitoring/trend/memos', memo).then(res => res.data);
}

export function deleteMemo(tcCnt) {
  return axiosInstance.delete(`/api/monitoring/trend/memos/${tcCnt}`).then(res => res.data);
}

// TREND 설비별 화면 설정(펜 색 · Y축 배정 · 축 설정) — ez_scada.tb_trend_cfg, cfgJson은 문자열(JSON)
export function getTrendCfg() {
  return axiosInstance.get('/api/monitoring/trend/cfg').then(res => res.data);
}

export function saveTrendCfg(equipId, cfgJson, updUser) {
  return axiosInstance.put(`/api/monitoring/trend/cfg/${encodeURIComponent(equipId)}`, { cfgJson, updUser }).then(res => res.data);
}
