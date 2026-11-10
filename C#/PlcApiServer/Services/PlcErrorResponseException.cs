// ============================================================================
// PlcErrorResponseException.cs
// ============================================================================
// [파일 역할]
//   "통신은 정상인데 PLC가 이 요청을 거부했다"(주소 범위 초과, 없는 영역 등)를 나타내는 예외.
//   PlcService.WithConnectionAsync가 이 예외만은 통신 장애로 보지 않는다:
//     - TCP 연결을 끊지 않는다 (응답을 끝까지 다 읽은 뒤에 던지므로 스트림이 깨끗하다)
//     - 실패 횟수/쿨다운을 올리지 않는다 (PLC가 대답했으니 연결은 살아 있다)
//   그래서 잘못된 주소 태그 1개 때문에 같은 PLC의 나머지 요청까지 막히지 않는다.
//
// ※ 응답 바이트를 "끝까지 다 읽은 다음"에만 던져야 한다. 덜 읽고 던지면 남은 바이트가 다음 요청의
//   응답으로 섞인다 — 그래서 지금은 LS/Modbus만 사용하고, 미쓰비시는 오류 응답 뒤 부가정보(9바이트)를
//   다 읽도록 고친 다음에 적용한다.
// ============================================================================

namespace PlcApiServer.Services;

public sealed class PlcErrorResponseException : Exception
{
    // "LS" | "MODBUS" | "MITSUBISHI"
    public string Protocol { get; }

    // PLC가 돌려준 오류코드 (LS: 응답 바디의 에러 상태값, Modbus: 예외코드 0x01~)
    public int ErrorCode { get; }

    // true면 "지금은 바빠서 못 함" 같은 일시적 거부(Modbus 0x04/0x05/0x06)라 다음에 다시 시도하면
    // 성공할 수 있다 — 주소 자체가 잘못된 게 아니므로 폴러가 그 주소를 격리하면 안 된다.
    public bool IsTransient { get; }

    public PlcErrorResponseException(string message, string protocol, int errorCode, bool isTransient = false)
        : base(message)
    {
        Protocol    = protocol;
        ErrorCode   = errorCode;
        IsTransient = isTransient;
    }
}
