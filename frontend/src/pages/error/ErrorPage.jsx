import { useEffect, useRef, useState } from 'react';
import logo from '../../assets/logo.svg';
import { reportClientError } from '../../api/errorLogApi';
import './ErrorPage.css';

/**
 * 공통 오류 화면 — 흰 바탕 · 가는 선 · 먹색/회색 글자 · YM 로고. 폰에서도 맞게 반응형(520px 이하는 단추가 세로로 꽉 참).
 * 라우터 훅을 쓰지 않는다 — 화면이 깨져 ErrorBoundary가 띄울 때도, 라우터 밖에서도 그대로 동작해야 해서(이동은 전부 일반 링크).
 *
 *   401 보안 오류(로그인 정보 없음 · 만료)   403 권한 없음   404 없는 주소   500 화면 오류   503 서버 연결 불가
 *
 * report=true면 화면이 뜰 때 서버(base_error_log)에 한 건 남기고 접수번호를 보여 준다.
 * 401은 서버가 이미 기록했으니(errorId로 받음) 다시 보내지 않는다.
 */
export const ERROR_INFO = {
  401: { title: '보안 오류 · 로그인이 필요합니다', desc: '로그인 정보가 없거나 로그인 시간이 만료되어 요청을 처리하지 못했습니다. 다시 로그인한 뒤 이용해주세요.' },
  403: { title: '접근 권한이 없습니다', desc: '이 화면을 볼 권한이 없습니다. 필요하면 관리자에게 권한을 요청하세요.' },
  404: { title: '페이지를 찾을 수 없습니다', desc: '주소가 잘못되었거나 이동 · 삭제된 화면입니다. 주소를 다시 확인해주세요.' },
  500: { title: '화면을 표시하는 중 오류가 발생했습니다', desc: '일시적인 문제일 수 있습니다. 새로고침해도 계속되면 접수번호와 함께 관리자에게 알려주세요.' },
  503: { title: '서버에 연결할 수 없습니다', desc: '서버가 꺼져 있거나 네트워크에 문제가 있습니다. 잠시 후 다시 시도해주세요.' },
};

/** ?a=1&token=abc → ?a=1&token=*** (서버 기록 쪽과 같은 규칙) */
function maskSecrets(search) {
  return search.replace(/([?&](?:[^=&]*(?:token|pass|pwd|secret|auth)[^=&]*))=[^&]*/gi, '$1=***');
}

function pad(n) { return String(n).padStart(2, '0'); }
function nowText() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** 폰이면 모바일 홈(/m), 아니면 처음 화면(/) — 로그인 전이면 /로 가도 로그인 화면으로 이어진다 */
function homeHref() {
  const mobile = window.location.pathname.startsWith('/m/') || window.location.pathname === '/m'
    || (window.matchMedia && window.matchMedia('(max-width: 768px)').matches);
  return mobile ? '/m' : '/';
}

export default function ErrorPage({ code = 404, errorId = null, report = false, detail = '' }) {
  const info = ERROR_INFO[code] ?? ERROR_INFO[500];
  const [id, setId] = useState(errorId);
  const [when] = useState(nowText);
  // 화면에 보이는 주소도 token · password 같은 값은 가린다(화면을 캡처해 전달해도 안전하게)
  const [where] = useState(() => `${window.location.pathname}${maskSecrets(window.location.search)}`);
  const sent = useRef(false);

  useEffect(() => {
    if (!report || sent.current) return;
    sent.current = true; // StrictMode로 효과가 두 번 돌아도 한 번만 보낸다
    reportClientError({
      code,
      url: window.location.pathname,
      query: maskSecrets(window.location.search).replace(/^\?/, ''),
      message: detail || info.title,
    }).then((n) => { if (n) setId(n); });
  }, [report, code, detail, info.title]);

  const auth = code === 401;
  const showWhere = code === 404 || code === 500;

  return (
    <div className="err-wrap">
      <main className="err-card" role="alert">
        <img className="err-logo" src={logo} alt="YOUNG MOBILITY" />
        <div className="err-code">{code}</div>
        <h1 className="err-title">{info.title}</h1>
        <p className="err-desc">{info.desc}</p>
        <dl className="err-info">
          <div><dt>일시</dt><dd>{when}</dd></div>
          {showWhere && <div><dt>주소</dt><dd className="err-where">{where}</dd></div>}
          {id && <div><dt>접수번호</dt><dd>{id}</dd></div>}
        </dl>
        <div className="err-btns">
          {auth && <a className="err-btn primary" href="/login">로그인 화면으로</a>}
          {code === 500 && <button type="button" className="err-btn primary" onClick={() => window.location.reload()}>새로고침</button>}
          {code === 503 && <button type="button" className="err-btn primary" onClick={() => window.location.reload()}>다시 시도</button>}
          {(code === 403 || code === 404) && <button type="button" className="err-btn primary" onClick={() => window.history.back()}>이전 화면</button>}
          {!auth && <a className="err-btn" href={homeHref()}>처음으로</a>}
          {auth && <button type="button" className="err-btn" onClick={() => window.history.back()}>이전 화면</button>}
        </div>
      </main>
    </div>
  );
}
