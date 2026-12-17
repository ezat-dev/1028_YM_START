import axiosInstance from './axiosInstance';

/**
 * 화면이 직접 알아챈 오류(없는 화면 주소 404 · 화면 그리기 실패 500 · 오류 화면 직접 열기 등)를 서버에 남긴다.
 * 서버가 직접 본 오류(401 · API 오류)는 서버가 알아서 기록하므로 여기로 보내지 않는다.
 * 보낸 사람 IP · 로그인 아이디는 서버가 요청에서 채운다. 실패해도 화면에는 영향이 없다(null 반환).
 * @returns 접수번호(base_error_log.log_id) 또는 null
 */
export function reportClientError({ code, url, query, message }) {
  return axiosInstance
    .post('/api/base/errorLog', { code, url, query, message })
    .then((res) => res.data?.data?.errorId ?? null)
    .catch(() => null);
}
