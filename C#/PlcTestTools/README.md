# PlcTestTools — PLC 없이 PlcApiServer 통신·폴링 시험하기

실제 PLC 없이 **이 PC 안(127.0.0.1)에서** LS·미쓰비시 PLC를 흉내 내는 시뮬레이터와,
실행 중인 PlcApiServer(5050)에 대고 폴링·통신·로그를 확인하는 테스트 모음입니다.
설치할 것 없이 **Python 3 기본 기능**과 **.NET 8 SDK**만 씁니다.

> 서버 코드(`C#/PlcApiServer`)와 따로 둔 폴더입니다. 서버 폴더 안에 두면 서버 빌드에 테스트 코드가 섞이기 때문입니다.

## 폴더 구성

| 파일 | 설명 |
|---|---|
| `sim/lssim.py` | **LS PLC 시뮬레이터** (FEnet XGT). P·M·K·F·T·C·L·N·D·R 영역, 연속 읽기/쓰기, 개별 비트 쓰기. 실제 PLC처럼 에러 응답 뒤에 2바이트를 더 붙임. 헤더 BCC 검사 |
| `sim/mcsim.py` | **미쓰비시 PLC 시뮬레이터** (MC 3E Binary). D·W·R·TN·CN·M·L·X·Y·B·S 등. 80점 초과·범위 밖 주소는 `0xC056` + 에러 정보 9바이트로 거부 |
| `sim/silent.py` | **응답 없는 PLC** — 접속은 받고 대답을 안 함 (응답 시간 초과 시험용) |
| `harness/` | C# 단위 시험 — 서버 코드를 그대로 불러 주소 해석·통신·폴링 비트 추출을 시험 |
| `fulltest.py` | LS+미쓰비시 혼합, 디바이스 영역, URL 읽기·쓰기, 태그 8,500개 부하, 통신 끊김·복구 |
| `perplc_test.py` | PLC별 폴링 — 장애 PLC 격리, 알람 기록, PLC 비활성화·재활성화 |
| `detail_test.py` | PLC별 폴링 주기(tb_plc.*_poll_ms) — 입력 검증, 재시작 전후, 주기별 바퀴 수 등 |
| `fix_test.py` | 2026-11-09 수정 검증 — 미쓰비시 에러 응답, 유휴·삭제 PLC 연결 닫기, [통신중지] 로그, 문자열 시간 제한 |
| `verify_live.py` | **실제 PLC 읽기 전용** 교차 검증 — 폴더 태그 값과 직접 읽은 워드 값이 같은지 |
| `restart_server.ps1` | 워치독 작업으로 서버 재시작 (`-Build` 붙이면 Release 빌드 후 재시작) |

## 시뮬레이터 원리

```
PlcApiServer ──TCP──▶ lssim.py (127.0.0.1:22004)      ← 실제 PLC처럼 포트를 열고 기다림
   요청 패킷을 해석 → 프로그램 안의 메모리 배열에서 값을 읽고/써서 → 실제 PLC와 같은 형식으로 응답
테스트 스크립트 ──▶ 조작 포트(22005)  "SETW D 1000 5000"  → 값을 바꾸고, 서버 화면에 언제 반영되는지 잰다
```

- 조작 포트 = 통신 포트 + 1 — `SETW 영역 워드 값` / `GETW 영역 워드` / `SETB`·`GETB`(미쓰비시 비트) / `STATS` / `RESET`
- **래더가 없습니다.** 값을 넣고 꺼내기만 하므로, 래더가 덮어쓰는 영역(예: MASTER D11100대) 같은 동작은 실제 PLC에서만 확인됩니다.

## 실행 방법

전제: PlcApiServer가 5050에서 실행 중(워치독), DB(ez_scada) 접속 가능. 명령은 이 폴더에서 실행합니다.

```bash
# 1) C# 단위 시험 (LS 시뮬레이터를 먼저 띄움)
python -I sim/lssim.py 22004 20000          # 다른 창에서 실행 (D 영역 20000워드)
dotnet run --project harness -c HarnessTest

# 2) 혼합·부하·끊김 시험 — setup이 시뮬레이터(LS 22004, 미쓰비시 25000)를 띄우고 cleanup이 끈다
python -I -X utf8 fulltest.py setup
python -I -X utf8 fulltest.py mixed
python -I -X utf8 fulltest.py load
python -I -X utf8 fulltest.py comm
python -I -X utf8 fulltest.py cleanup

# 3) PLC별 폴링 / 주기 / 수정 검증 — setup이 시뮬레이터를 직접 띄움
python -I -X utf8 perplc_test.py setup && python -I -X utf8 perplc_test.py run && python -I -X utf8 perplc_test.py cleanup
python -I -X utf8 fix_test.py setup   # → restart_server.ps1 → fix_test.py run → fix_test.py cleanup → restart_server.ps1

# 4) 실제 PLC 교차 검증 (읽기만 함)
python -I -X utf8 verify_live.py 7 default
```

## 주의

- 테스트는 **DB에 테스트용 PLC·태그를 넣었다가 cleanup에서 지웁니다.** 이름 규칙: PLC `LOGTEST`·`MCTEST`·`SILENT`·`REFUSED`·`T_*`·`PT_*`·`F_*`, 태그 `MIX`·`LOAD`·`PP`·`IT`·`DT`·`FX`로 시작. 실제 PLC ID와 겹치지 않게 하세요.
- 중간에 멈추면 **꼭 cleanup을 돌리세요.** 남은 테스트 PLC가 계속 폴링됩니다.
- `detail_test.py`·`fix_test.py`는 **서버를 재시작**합니다 (폴링 주기는 시작 때 한 번 읽기 때문).
- 테스트 중 끊김/복구 로그(`watchdog.log`, `D:\ER_LOG`)에 테스트 PLC 이름으로 기록이 남습니다.
- `verify_live.py` 외에는 실제 PLC에 접속하지 않습니다.
- 엑셀 MASTER 주소 전체 해석 검사는 `testdata/points.txt`(엑셀 덤프)가 있을 때만 실행됩니다 (없으면 건너뜀, 저장소에는 안 올림).
