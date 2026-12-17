/*
 * 한글 검색 — 정확히 안 쳐도 찾는다.
 *  - 띄어쓰기 · 하이픈 · 괄호 같은 기호는 무시("현대 모비스" = "현대모비스" = "현대-모비스")
 *  - 초성만 쳐도 된다("ㅎㄷㅁㅂㅅ" → 현대모비스), 초성과 글자를 섞어도 된다("현ㄷ")
 *  - 글자를 다 안 쳐도 된다 — 지금 치는 중인 글자(받침 없는 "혀", 받침만 치는 중인 "몹")도 맞춘다
 *  - 한 글자만 쳐도 되고, 글자가 어디에 있어도(앞이 아니어도) 나온다
 *  - 단어를 띄어 쓰면 모두 들어 있는 것만 나온다("울산 KD")
 * 영문은 대소문자를 가리지 않는다.
 */

const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
// 받침 → 다음 글자의 초성으로 넘어갈 수 있는 자음(겹받침은 앞 자음만 본다)
const JONG_TO_CHO = [
  '', 'ㄱ', 'ㄲ', 'ㄱ', 'ㄴ', 'ㄴ', 'ㄴ', 'ㄷ', 'ㄹ', 'ㄹ', 'ㄹ', 'ㄹ', 'ㄹ', 'ㄹ', 'ㄹ', 'ㄹ',
  'ㅁ', 'ㅂ', 'ㅂ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ',
];

const isSyllable = (c) => c >= 0xac00 && c <= 0xd7a3;
const parts = (c) => {
  const n = c - 0xac00;
  return { cho: Math.floor(n / 588), jung: Math.floor((n % 588) / 28), jong: n % 28 };
};
const KEEP = /[^0-9a-zㄱ-ㆎ가-힣]/g;

/** 비교용 글자로 — 소문자, 기호 · 공백 제거 */
export const normalizeText = (s) => String(s ?? '').toLowerCase().replace(KEEP, '');

// 쓰는 사람이 친 글자 한 개(q)가 본문 글자 한 개(t)와 맞는가
function charMatch(q, t) {
  if (q === t) return true;
  const qc = q.charCodeAt(0);
  const tc = t.charCodeAt(0);
  const ci = CHO.indexOf(q);
  if (ci >= 0) return isSyllable(tc) && parts(tc).cho === ci; // 초성만 친 글자
  if (isSyllable(qc) && isSyllable(tc)) {
    const a = parts(qc);
    const b = parts(tc);
    if (a.cho !== b.cho || a.jung !== b.jung) return false;
    return a.jong === 0 || a.jong === b.jong; // 받침 없이 친 글자는 받침이 무엇이든 맞춘다("혀" → 현 · 혁)
  }
  return false;
}

function matchAt(text, q, start) {
  for (let k = 0; k < q.length; k += 1) if (!charMatch(q[k], text[start + k])) return false;
  return true;
}

function findIn(text, q) {
  const last = text.length - q.length;
  for (let i = 0; i <= last; i += 1) if (matchAt(text, q, i)) return i;
  return -1;
}

// 마지막 글자가 받침까지 쳐진 채(예: "몹")면 "모" + 다음 글자 초성 "ㅂ"으로도 풀어 본다 — 치는 도중 목록이 비지 않게
function variantsOf(q) {
  const out = [q];
  const lc = q.charCodeAt(q.length - 1);
  if (isSyllable(lc)) {
    const { cho, jung, jong } = parts(lc);
    const next = JONG_TO_CHO[jong];
    if (jong && next) out.push(q.slice(0, -1) + String.fromCharCode(0xac00 + cho * 588 + jung * 28) + next);
  }
  return out;
}

/**
 * 검색어 → 판정 함수. 판정 함수는 (비교용 글자 목록)을 받아 맞으면 순위 점수(작을수록 위), 안 맞으면 -1.
 * texts는 normalizeText를 거친 글자 여러 개(품번 · 품명 · 코드처럼 항목별).
 * 띄어 쓴 단어마다 "어느 항목에든" 들어 있으면 맞다 — "stud 06206"처럼 품명 단어 + 품번 일부를 섞어 쳐도 나온다.
 */
export function makeMatcher(query) {
  const tokens = String(query ?? '').trim().split(/\s+/).map(normalizeText).filter(Boolean);
  if (tokens.length === 0) return () => 0;
  const tokenVariants = tokens.map(variantsOf);
  return (texts) => {
    let score = 0;
    for (let k = 0; k < tokenVariants.length; k += 1) {
      let at = -1;
      for (let ti = 0; ti < texts.length; ti += 1) {
        for (const v of tokenVariants[k]) {
          const i = findIn(texts[ti], v);
          if (i >= 0 && (at < 0 || i < at)) at = i;
        }
      }
      if (at < 0) return -1;
      score += at;
    }
    return score;
  };
}
