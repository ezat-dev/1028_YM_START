import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { makeMatcher, normalizeText } from '../../utils/koreanSearch';
import './ComboSelect.css';

/**
 * 검색되는 드롭다운 — <select>처럼 고르되, 칸에 글자를 치면 목록이 바로 걸러진다.
 * 띄어쓰기 · 초성 · 한 글자만 쳐도 찾는다(utils/koreanSearch.js).
 *
 * options: [{ value, label, search? }]  — search는 찾을 글자(문자열 또는 문자열 배열). 없으면 label로 찾는다.
 * allLabel: 주면 맨 위에 "전체 ○○" 같은 빈 값('') 선택지를 둔다(조회 조건용). 안 주면 값을 못 비운다(placeholder만).
 * onChange(value) — 고른 값(문자열)
 * className은 바깥 상자에, inputClassName은 입력칸에 붙는다.
 */
const MAX_SHOWN = 200;

export default function ComboSelect({
  id,
  value,
  onChange,
  options,
  placeholder = '선택',
  allLabel,
  disabled = false,
  className = '',
  inputClassName = '',
  ariaLabel,
  emptyText = '검색 결과가 없습니다.',
  autoFocus = false,
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState(null); // null: 치는 중이 아님(고른 값을 보여 줌)
  const [active, setActive] = useState(0);
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const uid = useId();
  const listId = `${uid}-list`;

  // 비교용 글자는 옵션이 바뀔 때만 만든다(제품 1만 건도 칠 때마다 다시 만들지 않게)
  const indexed = useMemo(
    () => options.map((o) => ({ o, keys: (Array.isArray(o.search) ? o.search : [o.search ?? o.label]).map(normalizeText) })),
    [options],
  );

  const selected = useMemo(() => options.find((o) => String(o.value) === String(value ?? '')), [options, value]);
  const shownLabel = selected ? selected.label : (value === '' || value == null) && allLabel ? allLabel : '';

  const { items, total } = useMemo(() => {
    let list;
    if (query == null || query.trim() === '') {
      list = indexed.map((x) => x.o);
    } else {
      const match = makeMatcher(query);
      const hit = [];
      indexed.forEach((x, i) => {
        const s = match(x.keys);
        if (s >= 0) hit.push({ o: x.o, s, i });
      });
      hit.sort((a, b) => a.s - b.s || a.i - b.i); // 앞에서부터 맞는 것 먼저, 같으면 원래 순서
      list = hit.map((h) => h.o);
    }
    const all = allLabel && (query == null || query.trim() === '') ? [{ value: '', label: allLabel, isAll: true }, ...list] : list;
    return { items: all.slice(0, MAX_SHOWN + (allLabel ? 1 : 0)), total: all.length };
  }, [indexed, query, allLabel]);

  // 열 때 지금 고른 항목에 커서를 둔다
  useEffect(() => {
    if (!open) return;
    const cur = items.findIndex((o) => String(o.value) === String(value ?? ''));
    setActive(query == null && cur >= 0 ? cur : 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, query]);

  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active, open, items]);

  const close = () => { setOpen(false); setQuery(null); };
  const pick = (o) => {
    if (o && String(o.value) !== String(value ?? '')) onChange(String(o.value));
    close();
  };

  const onKeyDown = (e) => {
    if (e.nativeEvent.isComposing && e.key === 'Enter') return; // 글자 조합 중 Enter는 글자 확정용
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) setOpen(true); else setActive((a) => Math.min(a + 1, items.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (open) setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === 'Enter') {
      if (open) { e.preventDefault(); pick(items[active]); } // 팝업 서식이 저장되지 않게
    } else if (e.key === 'Escape') {
      if (open) { e.preventDefault(); close(); } // 팝업이 같이 닫히지 않게
    } else if (e.key === 'Tab') {
      close();
    }
  };

  return (
    <div className={`mes-combo${disabled ? ' is-disabled' : ''} ${className}`.trim()}>
      <input
        ref={inputRef}
        id={id}
        className={`mes-combo-input ${inputClassName}`.trim()}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-label={ariaLabel}
        autoComplete="off"
        spellCheck={false}
        autoFocus={autoFocus}
        disabled={disabled}
        placeholder={placeholder}
        value={open && query != null ? query : shownLabel}
        onFocus={(e) => { setOpen(true); setQuery(null); const el = e.target; setTimeout(() => el.select(), 0); }}
        onClick={() => setOpen(true)}
        onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
        onBlur={close}
        onKeyDown={onKeyDown}
      />
      {open && !disabled && (
        <ul ref={listRef} id={listId} className="mes-combo-list" role="listbox">
          {items.length === 0 && <li className="mes-combo-empty">{emptyText}</li>}
          {items.map((o, i) => {
            const isSel = String(o.value) === String(value ?? '');
            return (
              <li
                key={o.isAll ? '__all' : o.value}
                role="option"
                aria-selected={isSel}
                data-active={i === active}
                className={`mes-combo-opt${i === active ? ' is-active' : ''}${isSel ? ' is-selected' : ''}${o.isAll ? ' is-all' : ''}`}
                onMouseDown={(e) => { e.preventDefault(); pick(o); }}
                onMouseMove={() => setActive(i)}
              >
                {o.label}
              </li>
            );
          })}
          {total > items.length && <li className="mes-combo-more">외 {(total - items.length).toLocaleString()}건 — 더 입력하면 좁혀집니다</li>}
        </ul>
      )}
    </div>
  );
}
