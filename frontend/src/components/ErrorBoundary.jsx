import { Component } from 'react';
import ErrorPage from '../pages/error/ErrorPage';

/**
 * 화면을 그리다 오류가 나면(코드 오류 · 예상 못 한 데이터) 하얀 빈 화면 대신 500 오류 화면을 보여 주고 서버에 기록한다.
 * 이벤트 핸들러 · API 호출 오류는 여기서 잡히지 않는다(각 화면이 메시지로 안내).
 */
export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    // 개발자 도구에서 원인을 볼 수 있게 남긴다
    // eslint-disable-next-line no-console
    console.error('[ErrorBoundary]', error, info?.componentStack);
  }

  render() {
    const { error } = this.state;
    if (error) {
      return <ErrorPage code={500} report detail={`${error.name}: ${error.message}`} />;
    }
    return this.props.children;
  }
}
