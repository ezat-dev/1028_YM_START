// ============================================================================
// PlcService.Ls.cs  (partial class — LS산전 XGT 시리즈, FEnet 프로토콜 구현)
// ============================================================================
// [파일 역할]
//   PlcService의 PlcType == "LS" 일 때 실제로 패킷을 만들고 파싱하는 부분.
//   LS전기 공식 "XGT FEnet I/F Module" 매뉴얼 기준으로 두 가지 명령을 쓴다:
//     (1) 워드 — "Continuous"(연속, 데이터 타입 h0014) 모드, "%<영역>B<바이트주소>" 표기
//         → LsReadWordsAsync / LsWriteWordAsync (D/M/L/P/K/F/T/C/N/R 모든 영역 공통)
//     (2) 비트 쓰기 — "Individual"(개별, 데이터 타입 h0000 = Bit) 모드, "%<영역>X<비트번호>" 표기
//         → LsIndividualWriteBitAsync (P/M/K/F/L 비트 영역만)
//
// [비트는 어떻게 다루나]
//   - 비트 읽기는 전부 "그 비트가 들어 있는 워드를 (1) 연속 모드로 읽고 서버에서 비트를 잘라내는" 방식이다.
//     실기에서 검증된 워드 경로만 쓰고, 같은 워드의 비트 16개를 요청 1번으로 읽는다.
//   - 비트 쓰기: 모든 영역 공통으로 워드를 읽고 → 그 비트만 바꿔 → 다시 쓴다 (예: D11153.A, P0002.1, M0010A)
//       (LsWriteWordBitRmwAsync — 읽기~쓰기를 락 하나 안에서 처리해 우리 서버의 다른 요청은 끼어들 수 없다.
//        단 그 몇 ms 사이에 PLC 래더/P2P가 같은 워드의 다른 비트를 바꾸면 그 변경은 덮어쓴다.)
//       실기(192.168.1.238, 2026-11-09)에서 D15001.0~F 쓰기가 XG5000 화면과 같은 칸에 반영되는 것을 확인했다.
//       P/M/K/F/L만 PlcService.LsIndividualBitWriteEnabled(appsettings "LsPlc:AllowIndividualBitWrite")가
//       true면 (2) 개별 비트 쓰기로 보낸다 — %MX 비트 번호 매칭이 실기 미검증이라 기본은 false.
//   - 비트 번호(int 하나로 주고받는 API)는 "워드*16 + 비트"다. 예: M0010A = 10*16+10 = 170.
//
// [처리 흐름]
//   웹 → 5050 → Program.cs 핸들러 → PlcService.ReadWordsAsync/WriteWordAsync/ReadBitsAsync/WriteBitAsync/
//     WriteWordBitAsync (PlcService.cs) → PlcType이 LS면 이 파일의 메서드
//     → WithConnectionAsync(PlcService.cs)로 TCP 연결 확보 → FEnet 헤더 + 명령 바디를 소켓에 write
//     → 응답을 ReadFullAsync로 정확한 길이만큼 읽고 파싱 → ushort[]/bool[]로 돌려준다.
//   ※ DB(MariaDB)는 전혀 관여하지 않는다.
//
// [검증 상태]
//   실기(XBM-DN32H2)에서 연속 모드 워드 읽기/쓰기는 D뿐 아니라 %MB/%LB/%PB 등에서도 정상 동작
//   (100워드 이상 다중 읽기 포함) 확인됨. 개별 모드 비트 쓰기는 OFF만 검증되고 ON은 검증 실패 이력이 있다.
// ============================================================================

using System.Net.Sockets;
using System.Text;

namespace PlcApiServer.Services;

public partial class PlcService
{
    // P/M/K/F/L 비트를 FEnet 개별 비트 쓰기로 보낼지 — false(기본)면 D와 같은 워드 읽고-고쳐-쓰기로 쓴다.
    // Program.cs가 시작할 때 appsettings "LsPlc:AllowIndividualBitWrite"로 채운다.
    public static bool LsIndividualBitWriteEnabled { get; set; }

    //  LS XGT — 워드 읽기 (Continuous 모드, 모든 영역 공통)
    //  startD: 워드 주소, count: 읽을 워드 개수, area: 디바이스 영역(D/M/L/P 등, 기본값 "D")
    private async Task<ushort[]> LsReadWordsAsync(int startD, int count, string area = "D")
    {
        return await WithConnectionAsync(ns => LsReadWordsOnStreamAsync(ns, startD, count, area));
    }

    //  LS XGT — 워드 쓰기 (Continuous 모드, 모든 영역 공통). 워드 1개.
    private async Task LsWriteWordAsync(int dAddress, int value, string area = "D")
    {
        await WithConnectionAsync(ns => LsWriteWordOnStreamAsync(ns, dAddress, (ushort)value, area));
    }

    //  LS XGT — 워드 영역(D/R 등) 안의 비트 1개 쓰기: 읽고 → 그 비트만 바꿔 → 쓴다.
    //  읽기와 쓰기를 같은 락(WithConnectionAsync 한 번) 안에서 처리하므로 우리 서버의 다른 요청이
    //  그 사이에 같은 워드를 건드릴 수 없다. 이미 원하는 값이면 쓰지 않는다.
    private async Task LsWriteWordBitRmwAsync(string area, int word, int bit, bool value)
    {
        await WithConnectionAsync(async ns =>
        {
            ushort[] cur = await LsReadWordsOnStreamAsync(ns, word, 1, area);
            if (cur.Length == 0) throw new Exception($"비트 쓰기 전 현재값 읽기 실패 [{area}{word}]");
            ushort mask = (ushort)(1 << bit);
            ushort next = value ? (ushort)(cur[0] | mask) : (ushort)(cur[0] & ~mask);
            if (next == cur[0]) return;
            await LsWriteWordOnStreamAsync(ns, word, next, area);
        });
    }

    //  LS XGT — 비트 여러 개 읽기 (워드로 읽어서 비트를 잘라낸다).
    //  startBit: 비트 번호(워드*16+비트), count: 비트 개수.
    private async Task<bool[]> LsReadBitsFromWordsAsync(string area, int startBit, int count)
    {
        if (startBit < 0) throw new ArgumentOutOfRangeException(nameof(startBit), "비트 번호는 0 이상이어야 합니다.");
        if (count <= 0) return Array.Empty<bool>();
        int firstWord = startBit / 16;
        int lastWord = (startBit + count - 1) / 16;
        ushort[] words = await LsReadWordsAsync(firstWord, lastWord - firstWord + 1, area);

        var result = new bool[count];
        for (int i = 0; i < count; i++)
        {
            int bitNo = startBit + i;
            int wi = bitNo / 16 - firstWord;
            if (wi >= words.Length) throw new Exception($"PLC가 요청보다 적은 워드를 돌려줬습니다 ({words.Length}/{lastWord - firstWord + 1})");
            result[i] = ((words[wi] >> (bitNo % 16)) & 1) != 0;
        }
        return result;
    }

    // ── 이미 확보한 연결(ns) 위에서 동작하는 워드 읽기/쓰기 본체 ───────────────
    //  WithConnectionAsync 안에서 여러 명령을 이어서 보내야 할 때(읽고-고쳐-쓰기) 락을 다시 잡지 않도록 분리했다.

    //  FEnet 읽기(0x54) + 연속(0x14): "%<area>B<바이트주소>"부터 count*2 바이트
    private async Task<ushort[]> LsReadWordsOnStreamAsync(NetworkStream ns, int startD, int count, string area)
    {
        int byteAddress = startD * 2;                       // 워드 단위지만 FEnet Continuous는 바이트주소 사용
        byte[] deviceAscii = Encoding.ASCII.GetBytes($"%{area}B{byteAddress}");
        ushort byteCountToRead = (ushort)(count * 2);        // 워드 개수 → 바이트 개수 변환

        var body = new List<byte>();
        body.AddRange(new byte[] { 0x54, 0x00 });            // 명령: 읽기 요청 (h0054)
        body.AddRange(new byte[] { 0x14, 0x00 });            // 데이터 타입: Continuous (h0014)
        body.AddRange(new byte[] { 0x00, 0x00 });            // 예약
        body.AddRange(new byte[] { 0x01, 0x00 });            // 블록 수: 1 (연속 모드는 1만 가능)
        body.AddRange(BitConverter.GetBytes((ushort)deviceAscii.Length)); // 변수 이름 길이
        body.AddRange(deviceAscii);                          // "%DB<바이트주소>" ASCII
        body.AddRange(BitConverter.GetBytes(byteCountToRead)); // 읽을 바이트 수

        byte[] recvBody = await LsSendAndReceiveAsync(ns, body);
        return LsParseResponse(recvBody, (ushort)count);
    }

    //  FEnet 쓰기(0x58) + 연속(0x14): 워드 1개(2바이트)
    private async Task LsWriteWordOnStreamAsync(NetworkStream ns, int dAddress, ushort value, string area)
    {
        int byteAddress = dAddress * 2;
        byte[] deviceAscii = Encoding.ASCII.GetBytes($"%{area}B{byteAddress}");

        var body = new List<byte>();
        body.AddRange(new byte[] { 0x58, 0x00 });            // 명령: 쓰기 요청 (h0058)
        body.AddRange(new byte[] { 0x14, 0x00 });            // 데이터 타입: Continuous (h0014)
        body.AddRange(new byte[] { 0x00, 0x00 });            // 예약
        body.AddRange(new byte[] { 0x01, 0x00 });            // 블록 수: 1
        body.AddRange(BitConverter.GetBytes((ushort)deviceAscii.Length));
        body.AddRange(deviceAscii);                          // "%DB<바이트주소>" ASCII
        body.AddRange(new byte[] { 0x02, 0x00 });            // 쓸 바이트 수: 2 (워드 1개)
        body.AddRange(BitConverter.GetBytes(value));         // 실제 쓸 값 (리틀엔디안)

        byte[] wBody = await LsSendAndReceiveAsync(ns, body);
        LsCheckWriteResponse(wBody);
    }

    // ========================================================================
    // ── Individual 모드 — P/M/K/F/L 비트 쓰기 ──────────────────────────────
    //  매뉴얼 구조: 명령 | 타입 | 예약 | 블록 수 N | (변수 길이, 변수 이름) × N | (데이터 크기, 데이터) × N
    //  비트 1점이면 데이터 크기 1, 데이터 0x00/0x01.
    // ========================================================================
    private async Task LsIndividualWriteBitAsync(string area, int bitNumber, bool value)
    {
        byte[] deviceAscii = Encoding.ASCII.GetBytes($"%{area}X{bitNumber}");
        await WithConnectionAsync(async ns =>
        {
            var body = new List<byte>();
            body.AddRange(new byte[] { 0x58, 0x00 });               // 명령: 쓰기 요청 (h0058)
            body.AddRange(new byte[] { 0x00, 0x00 });               // 데이터 타입: Bit (h0000)
            body.AddRange(new byte[] { 0x00, 0x00 });               // 예약
            body.AddRange(new byte[] { 0x01, 0x00 });               // 블록 수: 1
            body.AddRange(BitConverter.GetBytes((ushort)deviceAscii.Length));
            body.AddRange(deviceAscii);                             // "%MX170" 등
            body.AddRange(new byte[] { 0x01, 0x00 });               // 데이터 크기: 1바이트
            body.Add(value ? (byte)0x01 : (byte)0x00);              // 비트 값
            // ⚠ 실기(XBM)에서 ON 쓰기 검증 실패 이력 — 프레임 구조는 매뉴얼과 같다. 래더 코일이 매 스캔
            //   덮어쓰는 비트였을 가능성도 있다. LsIndividualBitWriteEnabled가 false(기본)면 호출되지 않는다.

            byte[] wBody = await LsSendAndReceiveAsync(ns, body);
            LsCheckWriteResponse(wBody);
        });
    }

    // ── 공용: 요청 전송 → 20바이트 헤더 → 바디 길이만큼 수신 ───────────────
    private async Task<byte[]> LsSendAndReceiveAsync(NetworkStream ns, List<byte> body)
    {
        int id = Interlocked.Increment(ref _invokeId) & 0xFFFF;
        byte[] packet = BuildFenetHeader(body.ToArray(), (ushort)id);
        await ns.WriteAsync(packet);

        byte[] hdr = new byte[20];
        await ReadFullAsync(ns, hdr);

        // 응답이 어긋났는지(이전 응답의 찌꺼기가 섞였는지) 확인 — 어긋났으면 일반 예외로 던져
        // WithConnectionAsync가 연결을 끊고 새로 붙게 한다(어긋난 스트림을 계속 쓰면 값이 엉뚱하게 읽힌다).
        if (Encoding.ASCII.GetString(hdr, 0, 8) != "LSIS-XGT")
            throw new Exception("FEnet 응답 헤더가 올바르지 않습니다 (스트림 어긋남) — 재연결합니다.");
        ushort respId = BitConverter.ToUInt16(hdr, 14);
        if (respId != (ushort)id)
            throw new Exception($"FEnet 응답 번호 불일치 (요청 {id}, 응답 {respId}) — 재연결합니다.");

        ushort bodyLen = BitConverter.ToUInt16(hdr, 16);     // 헤더 16~17 = 뒤따라올 바디 길이
        if (bodyLen == 0) throw new Exception("PLC 응답 바디가 비어있습니다 (bodyLen=0).");

        byte[] recvBody = new byte[bodyLen];
        await ReadFullAsync(ns, recvBody);

        // 실기(192.168.1.238, XGB, 2026-11-09 확인): 에러 응답은 헤더에 바디 길이를 8로 적어 보내면서
        // 실제로는 에러 코드 2바이트를 뒤에 더 붙인다 (예: 바디 "55 00 14 00 00 00 FF FF" + "11 00").
        // 이 2바이트를 안 읽으면 다음 응답 앞에 끼어서 응답이 하나씩 어긋난다 → 짧게 기다려서 있으면 마저 읽는다.
        // (길이를 제대로 10으로 적어 보내는 장비면 여기 안 들어오고, 200ms 안에 아무것도 안 오면 없는 것으로 본다.)
        if (bodyLen == 8 && BitConverter.ToUInt16(recvBody, 6) != 0)
        {
            for (int i = 0; i < 10 && !ns.DataAvailable; i++) await Task.Delay(20);
            if (ns.DataAvailable)
            {
                byte[] errCode = new byte[2];
                await ReadFullAsync(ns, errCode);
                recvBody = [.. recvBody, .. errCode];
            }
        }
        return recvBody;
    }

    // 쓰기 응답 에러코드 확인 — 바디를 끝까지 읽은 뒤라 연결은 깨끗하다
    // (통신 장애가 아니라 "PLC가 거부함"으로 던진다 → WithConnectionAsync가 연결을 유지한다).
    private static void LsCheckWriteResponse(byte[] wBody)
    {
        if (wBody.Length < 8) throw new Exception($"쓰기 응답 바디 부족: {wBody.Length}바이트 (최소 8 필요)");
        LsThrowIfError(wBody, "PLC 쓰기 에러");
    }

    // 응답 바디 6~7 = 에러 상태(0이면 정상, 에러면 0xFFFF 등), 8~9 = 에러 코드(어떤 에러인지).
    // 로그에 "0xFFFF"만 남으면 원인을 알 수 없어서, 에러 코드가 있으면 그 값을 보여주고 ErrorCode로 쓴다.
    private static void LsThrowIfError(byte[] body, string what)
    {
        ushort status = BitConverter.ToUInt16(body, 6);
        if (status == 0) return;
        ushort code = body.Length >= 10 ? BitConverter.ToUInt16(body, 8) : status;
        throw new PlcErrorResponseException($"{what}: 0x{code:X4} (상태 0x{status:X4})", "LS", code);
    }

    //  LS 공용 헬퍼 — 읽기 응답 바디에서 실제 워드 값들을 뽑아낸다.
    //  응답 바디: 명령(2) 타입(2) 예약(2) 에러상태(2) 블록수/에러코드(2) 데이터크기(2) 데이터(N)
    private static ushort[] LsParseResponse(byte[] body, ushort requestedWordCount)
    {
        // 에러 응답은 짧게 온다 — 먼저 에러코드를 확인한다. 바디는 이미 다 읽었으므로 연결은 깨끗하다
        // → PlcErrorResponseException (주소 범위 초과 같은 "PLC가 거부함"이라 연결을 끊지 않는다).
        // "응답 바디 부족"은 프레임이 깨진 것이라 일반 예외 → 연결 재수립.
        if (body.Length >= 8) LsThrowIfError(body, "PLC READ 에러");
        if (body.Length < 12) throw new Exception($"응답 바디 부족: {body.Length}바이트 (최소 12 필요)");

        ushort actualByteCount = BitConverter.ToUInt16(body, 10);   // 실제로 담겨 온 데이터 바이트 수
        int dataOffset = body.Length - actualByteCount;             // 데이터 시작 위치 (뒤에서부터 계산)
        if (dataOffset < 12) throw new Exception($"응답 데이터 길이 이상: 바디 {body.Length}바이트, 데이터 {actualByteCount}바이트");

        var values = new List<ushort>();
        for (int i = 0; i < requestedWordCount; i++)
        {
            int off = dataOffset + (i * 2);
            if (off + 1 < body.Length)
                values.Add(BitConverter.ToUInt16(body, off));
        }
        return values.ToArray();
    }

    // FEnet 공통 헤더(20바이트) 조립
    //   0~9  : Company ID "LSIS-XGT" + 0x00 0x00
    //   10~11: PLC Info (요청에서는 예약, 0)
    //   12   : CPU Info (요청에서는 예약 — 기존 값 0xB0 유지, 실기 XBM에서 정상 동작 확인된 값)
    //   13   : Source of Frame — 0x33 = 클라이언트 → 서버(PLC)
    //   14~15: Invoke ID (요청-응답 매칭용)
    //   16~17: 바디 길이
    //   18   : FEnet 모듈 위치 (0)
    //   19   : BCC — 헤더 0~18바이트의 합(하위 1바이트). 무시하는 모듈에는 영향 없고, 검사하는 모듈에선 필수.
    private static byte[] BuildFenetHeader(byte[] body, ushort id)
    {
        byte[] pkt = new byte[20 + body.Length];
        Encoding.ASCII.GetBytes("LSIS-XGT").CopyTo(pkt, 0);
        pkt[12] = 0xB0;
        pkt[13] = 0x33;
        pkt[14] = (byte)(id & 0xFF);
        pkt[15] = (byte)((id >> 8) & 0xFF);
        pkt[16] = (byte)(body.Length & 0xFF);
        pkt[17] = (byte)(body.Length >> 8);
        int bcc = 0;
        for (int i = 0; i < 19; i++) bcc += pkt[i];
        pkt[19] = (byte)(bcc & 0xFF);
        body.CopyTo(pkt, 20);
        return pkt;
    }
}
