import axiosInstance from '../axiosInstance';

// 기준정보 > 설비관리 — 설비는 수십 대 이하라 페이징 없이 전체 목록을 받는다

export function getList(equipStatus, useYn, keyword) {
  return axiosInstance
    .get('/api/base/equipment', {
      params: { equipStatus: equipStatus || undefined, useYn: useYn || undefined, keyword: keyword || undefined },
    })
    .then((res) => res.data);
}

export function createEquipment(equipment) {
  return axiosInstance.post('/api/base/equipment', equipment).then((res) => res.data);
}

export function updateEquipment(equipId, equipment) {
  return axiosInstance.put(`/api/base/equipment/${equipId}`, equipment).then((res) => res.data);
}

export function deleteEquipments(equipIds) {
  return axiosInstance.post('/api/base/equipment/delete', equipIds).then((res) => res.data);
}

// 하위 설비 — 호기(MBF) 아래 전세척 · 소입로 n존 · 유조 · 유절 · 중간세척 · 소려로 n존 · 방청
export function getUnits(equipId) {
  return axiosInstance.get(`/api/base/equipment/${equipId}/unit`).then((res) => res.data);
}

export function createUnit(equipId, unit) {
  return axiosInstance.post(`/api/base/equipment/${equipId}/unit`, unit).then((res) => res.data);
}

// 기본 구성 넣기 — 하위 설비가 없는 호기에만
export function seedUnits(equipId, quenchZones, temperZones, userName) {
  return axiosInstance.post(`/api/base/equipment/${equipId}/unit/seed`, { quenchZones, temperZones, userName }).then((res) => res.data);
}

export function updateUnit(unitId, unit) {
  return axiosInstance.put(`/api/base/equipment/unit/${unitId}`, unit).then((res) => res.data);
}

export function deleteUnit(unitId) {
  return axiosInstance.delete(`/api/base/equipment/unit/${unitId}`).then((res) => res.data);
}
