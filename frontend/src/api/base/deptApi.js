import axiosInstance from '../axiosInstance';

// 기준정보 > 사용자관리 — 부서 목록 (base_dept). 사용자의 부서는 base_user.dept_name 글자로 잇는다
export function getDepts() {
  return axiosInstance.get('/api/base/dept').then((res) => res.data);
}

export function createDept(body) {
  return axiosInstance.post('/api/base/dept', body).then((res) => res.data);
}

// 이름을 바꾸면 그 부서의 사용자도 새 이름으로 바뀐다
export function updateDept(deptId, body) {
  return axiosInstance.put(`/api/base/dept/${deptId}`, body).then((res) => res.data);
}

// 사용자가 있는 부서는 서버가 거절한다
export function deleteDept(deptId) {
  return axiosInstance.delete(`/api/base/dept/${deptId}`).then((res) => res.data);
}
