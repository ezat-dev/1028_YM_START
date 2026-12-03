import React from 'react';
import ReactDOM from 'react-dom/client';
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css';
import 'tabulator-tables/dist/css/tabulator.min.css';
import './styles/global.css';
import './styles/tableHead.css';
import './styles/tableGrid.css';
import './styles/controls.css';
import './styles/baseType.css';
import App from './App';
import { initUiScale } from './utils/uiScale';

// 화면 크기별 배율(큰 모니터는 크게) — 첫 화면을 그리기 전에 맞춘다
initUiScale();

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
