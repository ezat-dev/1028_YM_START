import axiosInstance from '../axiosInstance';

// 기준정보 > 패턴관리 — 제품·거래처 정보(품번, 품명, 규격, 재질, 경도)는 조인해서 같이 온다

// equipCode: 비우면 전체 호기, '-'면 공통, 그 밖에는 그 호기(MBF1…)만 — 패턴이 수만 건이라 화면은 호기별로 받는다
export function getList(vendorId, productId, useYn, keyword, equipCode) {
  return axiosInstance
    .get('/api/base/pattern', {
      params: {
        vendorId: vendorId || undefined,
        productId: productId || undefined,
        useYn: useYn || undefined,
        keyword: keyword || undefined,
        equipCode: equipCode || undefined,
      },
    })
    .then((res) => res.data);
}

export function createPattern(pattern) {
  return axiosInstance.post('/api/base/pattern', pattern).then((res) => res.data);
}

export function updatePattern(patternId, pattern) {
  return axiosInstance.put(`/api/base/pattern/${patternId}`, pattern).then((res) => res.data);
}

export function deletePatterns(patternIds, userName) {
  return axiosInstance
    .post('/api/base/pattern/delete', patternIds, { params: { userName: userName || undefined } })
    .then((res) => res.data);
}

export function getHistory(patternId) {
  return axiosInstance.get(`/api/base/pattern/${patternId}/history`).then((res) => res.data);
}

/** 엑셀 업로드 — 등록(patternId 없음) · 수정(patternId 있음)을 한 번에. 하나라도 실패하면 모두 되돌림 */
export function bulkSavePatterns(rows, userName) {
  return axiosInstance
    .post('/api/base/pattern/bulk', rows, { params: { userName: userName || undefined }, timeout: 60000 })
    .then((res) => res.data);
}
