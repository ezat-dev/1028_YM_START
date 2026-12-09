import { useState } from 'react';
import logo from '../assets/logo.svg';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { login as loginApi } from '../api/authClient';
import InquiryDialog from './InquiryDialog';
import './LoginPage.css';

/*
 * 로그인 — 한 칸 가운데(2026-12-03 시안 2안).
 *   [위 줄: 회사 로고(assets/logo.svg)] [가운데: 옅은 회색 바탕 위 테두리 상자 하나 = 로그인 폼] [아래 줄: 요청 · 문의 단추 · 버전 'V x.y.z  Build yyMMdd']
 *   요청 · 문의는 팝업(InquiryDialog)으로 받아 base_inquiry에 저장. 버전은 package.json version + 빌드 날짜(vite define).
 *   폰: 상자 테두리 없이 폼만, 위 · 아래 줄은 그대로.
 * 애니메이션 · transition · 그림자 · 안내 문구 없이 정적으로.
 */
export default function LoginPage() {
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [inquiryOpen, setInquiryOpen] = useState(false);

  // Caps Lock 상태는 키 이벤트에서만 읽을 수 있어서, 비밀번호 칸에서 키를 누르거나 뗄 때마다 갱신한다.
  const updateCapsLock = (e) => setCapsLockOn(e.getModifierState?.('CapsLock') ?? false);

  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!loginId.trim() || !password.trim()) {
      setError('아이디와 비밀번호를 입력해주세요.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await loginApi(loginId.trim(), password);
      login(res.data, remember);
      // 로그인 뒤 첫 화면 = 설비(통합모니터링). 폰이면 MainLayout이 모바일 설비(/m/equip)로 넘긴다
      const dest = location.state?.from?.pathname || '/monitoring/integrated';
      navigate(dest, { replace: true });
    } catch (err) {
      setError(err.response?.data?.message ?? '로그인에 실패했습니다.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="lg-screen">
      <main className="lg-center">
        <div className="lg-box">
          <header className="lg-top">
            <img className="lg-logo" src={logo} alt="YOUNG MOBILITY" />
          </header>

          <form className="lg-form" onSubmit={handleSubmit} noValidate>
            <h1 className="lg-title">로그인</h1>

            <label className="lg-field">
              <span className="lg-label">아이디</span>
              <input
                className="lg-input"
                value={loginId}
                onChange={(e) => setLoginId(e.target.value)}
                autoFocus
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
              />
            </label>

            <div className="lg-field">
              <label className="lg-label" htmlFor="lg-password">비밀번호</label>
              <div className="lg-pw">
                <input
                  id="lg-password"
                  className="lg-input"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  onKeyDown={updateCapsLock}
                  onKeyUp={updateCapsLock}
                  onBlur={() => setCapsLockOn(false)}
                  autoComplete="current-password"
                />
                <button
                  type="button"
                  className="lg-pw-toggle"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-pressed={showPassword}
                >
                  {showPassword ? '숨기기' : '보기'}
                </button>
              </div>
              {capsLockOn && <p className="lg-hint" role="status">Caps Lock이 켜져 있습니다.</p>}
            </div>

            <label className="lg-remember">
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
              로그인 상태 유지
            </label>

            {error && <p className="lg-error" role="alert">{error}</p>}

            <button type="submit" className="lg-submit login-submit" disabled={submitting}>
              {submitting ? '로그인 중…' : '로그인'}
            </button>
          </form>

          <footer className="lg-bottom">
            <button type="button" className="lg-inquiry" onClick={() => setInquiryOpen(true)}>요청 · 문의</button>
            <span className="lg-ver">V {__APP_VERSION__}<span>Build {__BUILD_DATE__}</span></span>
          </footer>
        </div>
      </main>

      {inquiryOpen && <InquiryDialog loginId={loginId} onClose={() => setInquiryOpen(false)} />}
    </div>
  );
}
