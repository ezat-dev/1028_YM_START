import axiosInstance from '../axiosInstance';

// 기준정보 > 사용자권한 (메뉴별 CRUD 권한부여)
export function getAuthMenuItems(userId) {
  return axiosInstance.get(`/api/base/auth/${userId}`).then((res) => res.data);
}

export function saveAuthMenuItems(userId, items) {
  return axiosInstance.put(`/api/base/auth/${userId}`, items).then((res) => res.data);
}

// 권한 그룹 — 사용자 권한 = 소속 그룹의 메뉴 권한(사용자는 한 그룹에만 속함)
export function getAuthGroups() {
  return axiosInstance.get('/api/base/authGroup').then((res) => res.data);
}

export function createAuthGroup(body) {
  return axiosInstance.post('/api/base/authGroup', body).then((res) => res.data);
}

export function updateAuthGroup(groupId, body) {
  return axiosInstance.put(`/api/base/authGroup/${groupId}`, body).then((res) => res.data);
}

export function deleteAuthGroup(groupId) {
  return axiosInstance.delete(`/api/base/authGroup/${groupId}`).then((res) => res.data);
}

export function getAuthGroupMenus(groupId) {
  return axiosInstance.get(`/api/base/authGroup/${groupId}/menu`).then((res) => res.data);
}

export function saveAuthGroupMenus(groupId, items) {
  return axiosInstance.put(`/api/base/authGroup/${groupId}/menu`, items).then((res) => res.data);
}

export function assignAuthGroupMembers(groupId, userIds) {
  return axiosInstance.put(`/api/base/authGroup/${groupId}/member`, userIds).then((res) => res.data);
}

export function removeAuthGroupMember(groupId, userId) {
  return axiosInstance.delete(`/api/base/authGroup/${groupId}/member/${userId}`).then((res) => res.data);
}
